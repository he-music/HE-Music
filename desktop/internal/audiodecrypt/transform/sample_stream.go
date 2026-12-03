// 流式 MP4 样本 CTR 解密只需要前置样本表和一个可复用的样本缓冲区。
package transform

import (
	"bufio"
	"crypto/aes"
	"crypto/cipher"
	"encoding/binary"
	"errors"
	"io"
	"slices"
)

const sampleStreamHeaderLimit = 4 << 20

var errNotFaststart = errors.New("MP4 layout is not suitable for streaming decryption")

// readSampleHeader 读取到 mdat 头为止，不消费负载。返回 -1 表示 mdat 延伸到文件末尾。
// 无法流式处理时，返回的 prefix 与 src 中未消费的字节仍可拼回原文件。
func readSampleHeader(src *bufio.Reader) (prefix []byte, mediaBytes int64, err error) {
	prefix = make([]byte, 0, 64<<10)
	hasMoov := false
	for len(prefix)+8 <= sampleStreamHeaderLimit {
		kind, size, headerSize, err := peekSampleBox(src)
		if err != nil {
			return prefix, 0, err
		}
		if kind == "mdat" {
			if !hasMoov || len(prefix)+headerSize > sampleStreamHeaderLimit || size > uint64(maxAudioBytes-len(prefix)) {
				return prefix, 0, errNotFaststart
			}
			mediaBytes := int64(-1)
			if size != 0 {
				mediaBytes = int64(size) - int64(headerSize)
			}
			prefix, err = appendSampleBytes(prefix, src, headerSize)
			return prefix, mediaBytes, err
		}
		if size == 0 || size > uint64(sampleStreamHeaderLimit-len(prefix)) {
			return prefix, 0, errNotFaststart
		}
		prefix, err = appendSampleBytes(prefix, src, int(size))
		if err != nil {
			return prefix, 0, err
		}
		hasMoov = hasMoov || kind == "moov"
	}
	return prefix, 0, errNotFaststart
}

func peekSampleBox(src *bufio.Reader) (kind string, size uint64, headerSize int, err error) {
	headerSize = 8
	header, err := src.Peek(headerSize)
	if err != nil {
		return "", 0, 0, err
	}
	kind = string(header[4:8])
	size = uint64(binary.BigEndian.Uint32(header[:4]))
	if size == 1 {
		headerSize = 16
		header, err = src.Peek(headerSize)
		if err != nil {
			return "", 0, 0, err
		}
		size = binary.BigEndian.Uint64(header[8:16])
		if size == 0 {
			return "", 0, 0, errors.New("invalid extended MP4 box size")
		}
	}
	if size != 0 && size < uint64(headerSize) {
		return "", 0, 0, errors.New("invalid MP4 box size")
	}
	return kind, size, headerSize, nil
}

func appendSampleBytes(prefix []byte, src io.Reader, size int) ([]byte, error) {
	start := len(prefix)
	prefix = slices.Grow(prefix, size)[:start+size]
	n, err := io.ReadFull(src, prefix[start:])
	return prefix[:start+n], err
}

type sampleDecryptor struct {
	block      cipher.Block
	body       io.Reader
	sizes      []uint32
	encryption []encryptedSample
	scratch    []byte
	pending    []byte
	next       int
	err        error
}

func newSampleDecryptor(prefix []byte, body io.Reader, mediaBytes, total int64, key []byte) (*sampleDecryptor, error) {
	remaining := int64(maxAudioBytes) - int64(len(prefix))
	if total >= 0 {
		remaining = total - int64(len(prefix))
	}
	if mediaBytes == -1 {
		if total < 0 {
			return nil, errNotFaststart
		}
		mediaBytes = remaining
	}
	if mediaBytes < 0 || mediaBytes > remaining {
		return nil, errors.New("MP4 media box exceeds audio length")
	}
	layout, err := parseSampleLayout(prefix)
	if err != nil {
		return nil, err
	}
	largest, err := validateSampleSizes(layout.sizes, mediaBytes)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	// 只有校验成功后才改写原始前缀，失败时仍可回退整文件。
	layout.restoreFormat(prefix)
	return &sampleDecryptor{
		block: block, body: body, sizes: layout.sizes, encryption: layout.encryption,
		pending: prefix, scratch: make([]byte, largest),
	}, nil
}

func (d *sampleDecryptor) Read(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	if d.err != nil {
		return 0, d.err
	}
	for len(d.pending) == 0 {
		if d.next == len(d.sizes) {
			// mdat 以后的顶层 box 保持原样。
			return d.body.Read(p)
		}
		sample := d.scratch[:int(d.sizes[d.next])]
		if _, err := io.ReadFull(d.body, sample); err != nil {
			// 样本截断不是正常流结束，不能缓存部分明文。
			if errors.Is(err, io.EOF) {
				err = io.ErrUnexpectedEOF
			}
			d.err = err
			return 0, err
		}
		if len(sample) > 0 {
			decryptSencSampleInto(d.block, sample, sample, &d.encryption[d.next])
		}
		d.next++
		d.pending = sample
	}
	n := copy(p, d.pending)
	d.pending = d.pending[n:]
	return n, nil
}
