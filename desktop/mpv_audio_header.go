package main

import (
	"encoding/binary"
	"strings"
)

// 只查看送往 mpv 的音源开头，不额外请求，也不保留整段音频。
const mpvAudioHeaderLimit = 4 << 10

type mpvAudioHeader struct {
	codec string
	depth int
}

func (h *mpvAudioHeader) matches(codec string) bool {
	return h != nil && (h.codec == codec || h.codec == "pcm" && strings.HasPrefix(codec, "pcm_"))
}

// done 表示已经确认位深，或不再等待该响应的更多字节。
func inspectMpvAudioHeader(data []byte) (header mpvAudioHeader, done bool) {
	if len(data) < 4 {
		return header, false
	}
	switch string(data[:4]) {
	case "fLaC":
		if len(data) < 8 {
			return header, false
		}
		if data[4]&0x7f != 0 || data[5] != 0 || data[6] != 0 || data[7] != 34 {
			return header, true
		}
		if len(data) < 42 {
			return header, false
		}
		// STREAMINFO 同一字段包含采样率、声道数、位深及总采样数。
		packed := binary.BigEndian.Uint64(data[18:26])
		depth := 1 + int(packed>>36&31)
		if packed>>44 > 0 && depth >= 4 {
			header = mpvAudioHeader{codec: "flac", depth: depth}
		}
		return header, true
	case "RIFF", "RF64":
		return inspectMpvWaveHeader(data)
	default:
		return header, true
	}
}

func inspectMpvWaveHeader(data []byte) (header mpvAudioHeader, done bool) {
	if len(data) < 12 {
		return header, false
	}
	if string(data[8:12]) != "WAVE" {
		return header, true
	}
	for offset := 12; offset+8 <= len(data); {
		chunk := string(data[offset : offset+4])
		size := binary.LittleEndian.Uint32(data[offset+4 : offset+8])
		offset += 8
		switch chunk {
		case "fmt ":
			need := int(min(size, 40))
			if len(data)-offset < need {
				return header, false
			}
			return mpvWavePCMDepth(data[offset : offset+need]), true
		case "data":
			return header, true
		default:
			if size > mpvAudioHeaderLimit {
				return header, true
			}
			offset += int(size + size%2)
		}
	}
	return header, false
}

func mpvWavePCMDepth(format []byte) mpvAudioHeader {
	if len(format) < 16 {
		return mpvAudioHeader{}
	}
	read := binary.LittleEndian.Uint16
	depth := int(read(format[14:16]))
	if depth < 1 || depth > 64 {
		return mpvAudioHeader{}
	}
	switch read(format[:2]) {
	case 1: // WAVE_FORMAT_PCM
	case 0xfffe: // WAVE_FORMAT_EXTENSIBLE: 区分有效位深和容器宽度。
		const pcmSubFormat = "\x01\x00\x00\x00\x00\x00\x10\x00\x80\x00\x00\xaa\x00\x38\x9b\x71"
		if len(format) < 40 || read(format[16:18]) < 22 || string(format[24:40]) != pcmSubFormat {
			return mpvAudioHeader{}
		}
		valid := int(read(format[18:20]))
		if valid == 0 || valid > depth {
			return mpvAudioHeader{}
		}
		depth = valid
	default:
		return mpvAudioHeader{}
	}
	return mpvAudioHeader{codec: "pcm", depth: depth}
}
