package transform

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
)

var errAudioTooLarge = errors.New("audio body exceeds size limit")

// boundedAudioReader 区分刚好读满和超限，避免将截断的未知长度响应当成完整文件。
type boundedAudioReader struct {
	src       io.Reader
	remaining int64
}

func (r *boundedAudioReader) Read(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	if r.remaining == 0 {
		var extra [1]byte
		if _, err := io.ReadFull(r.src, extra[:]); err != nil {
			return 0, err
		}
		return 0, errAudioTooLarge
	}
	n, err := r.src.Read(p[:min(int64(len(p)), r.remaining)])
	r.remaining -= int64(n)
	return n, err
}

func (s *AudioServer) serveSampleAudio(w http.ResponseWriter, r *http.Request, key [32]byte, rawURL string, p Parameters) {
	resp, err := s.fetch(r.Context(), http.MethodGet, rawURL, p)
	if err != nil {
		http.Error(w, "audio upstream unavailable", http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()
	total := resp.ContentLength
	limit := int64(maxAudioBytes)
	if total >= 0 {
		limit = total
	}
	src := bufio.NewReader(&boundedAudioReader{src: resp.Body, remaining: limit})

	// 没有 ETag 或 Last-Modified，If-Range 无法匹配；长度未知时也不能计算区间。
	interval := ""
	if total >= 0 && r.Header.Get("If-Range") == "" {
		interval = strings.TrimSpace(r.Header.Get("Range"))
	}
	if strings.HasPrefix(interval, "bytes=") && strings.Contains(interval, ",") {
		s.fallbackSampleAudio(w, r, key, rawURL, src, p) // 多段区间仍由 ServeContent 处理。
		return
	}
	start, end, partial := parseSingleRange(interval, total)
	if interval != "" && (!partial || start >= total) {
		if partial {
			w.Header().Set("Content-Range", fmt.Sprintf("bytes */%d", total))
		}
		http.Error(w, "audio range unavailable", http.StatusRequestedRangeNotSatisfiable)
		return
	}

	prefix, mediaBytes, err := readSampleHeader(src)
	if err == nil {
		var dec *sampleDecryptor
		dec, err = newSampleDecryptor(prefix, src, mediaBytes, total, p.Key)
		if err == nil {
			s.writeSampleAudio(w, r, key, rawURL, dec, total, start, end, partial)
			return
		}
	}
	if !errors.Is(err, errNotFaststart) {
		http.Error(w, "audio upstream or decryption unavailable", http.StatusBadGateway)
		return
	}
	s.fallbackSampleAudio(w, r, key, rawURL, io.MultiReader(bytes.NewReader(prefix), src), p)
}

func (s *AudioServer) writeSampleAudio(w http.ResponseWriter, r *http.Request, key [32]byte, rawURL string, dec *sampleDecryptor, total, start, end int64, partial bool) {
	if start > 0 {
		if _, err := io.CopyN(io.Discard, dec, start); err != nil {
			http.Error(w, "audio upstream or decryption unavailable", http.StatusBadGateway)
			return
		}
	}
	audioHeaders(w, r)
	if total >= 0 {
		w.Header().Set("Accept-Ranges", "bytes")
	}
	full := !partial || (start == 0 && end == total-1)
	if partial {
		w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, end, total))
		w.Header().Set("Content-Length", strconv.FormatInt(end-start+1, 10))
		w.WriteHeader(http.StatusPartialContent)
	} else if total >= 0 {
		w.Header().Set("Content-Length", strconv.FormatInt(total, 10))
	}
	if !full {
		if _, err := io.CopyN(w, dec, end-start+1); err != nil {
			panic(http.ErrAbortHandler)
		}
		return
	}

	// 仅完整且长度已知的响应填缓存；短 Range 不再下载余下部分。
	var cache *bytes.Buffer
	var dst io.Writer = w
	if s.reserveSampleCache(total) {
		defer s.cacheFillBytes.Add(-total)
		cache = bytes.NewBuffer(make([]byte, 0, int(total)))
		dst = io.MultiWriter(w, cache)
	}
	n, err := io.Copy(dst, dec)
	if err != nil || (total >= 0 && n != total) {
		panic(http.ErrAbortHandler) // 已开始响应，必须中断而不是把截断流标成成功。
	}
	if cache != nil {
		s.store(key, cache.Bytes(), rawURL)
	}
}

// reserveSampleCache 给所有正在填充的流共享一个预算，不为缓存阻塞响应。
func (s *AudioServer) reserveSampleCache(size int64) bool {
	if size <= 0 {
		return false
	}
	for {
		filling := s.cacheFillBytes.Load()
		if size > s.options.CacheBytes-filling {
			return false
		}
		if s.cacheFillBytes.CompareAndSwap(filling, filling+size) {
			return true
		}
	}
}

func (s *AudioServer) fallbackSampleAudio(w http.ResponseWriter, r *http.Request, key [32]byte, rawURL string, src io.Reader, p Parameters) {
	ctx := r.Context()
	decoded, err := s.load(ctx, key, func() ([]byte, error) {
		data, err := s.decodeSampleFallback(ctx, src, p)
		if err == nil {
			s.store(key, data, rawURL)
		}
		return data, err
	})
	if err != nil {
		http.Error(w, "audio upstream or decryption unavailable", http.StatusBadGateway)
		return
	}
	serveDecodedAudio(w, r, decoded)
}

func (s *AudioServer) decodeSampleFallback(ctx context.Context, src io.Reader, p Parameters) ([]byte, error) {
	select {
	case s.decode <- struct{}{}:
		defer func() { <-s.decode }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	full, err := io.ReadAll(src) // 源由 boundedAudioReader 限流。
	if err != nil {
		return nil, err
	}
	return DecryptSamples(full, p, true)
}

// parseSingleRange 解析单段 Range 头。total<0 或没有 Range 时返回 hasRange=false。
func parseSingleRange(header string, total int64) (start, end int64, hasRange bool) {
	header = strings.TrimSpace(header)
	if header == "" || total < 0 {
		return 0, 0, false
	}
	spec, ok := strings.CutPrefix(header, "bytes=")
	if !ok || strings.Contains(spec, ",") {
		return 0, 0, false
	}
	first, last, found := strings.Cut(spec, "-")
	if !found {
		return 0, 0, false
	}
	if first == "" {
		n, err := strconv.ParseInt(strings.TrimSpace(last), 10, 64)
		if err != nil || n <= 0 {
			return 0, 0, false
		}
		return total - min(n, total), total - 1, true
	}
	s, err := strconv.ParseInt(strings.TrimSpace(first), 10, 64)
	if err != nil || s < 0 {
		return 0, 0, false
	}
	if last == "" {
		return s, total - 1, true
	}
	en, err := strconv.ParseInt(strings.TrimSpace(last), 10, 64)
	if err != nil || en < s {
		return 0, 0, false
	}
	return s, min(en, total-1), true
}
