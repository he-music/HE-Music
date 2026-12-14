package main

import (
	"bytes"
	"encoding/binary"
	"net/http"
	"net/http/httptest"
	"testing"
)

func mpvTestFLACHeader(depth int) []byte {
	data := make([]byte, 42)
	copy(data, "fLaC\x80\x00\x00\x22")
	binary.BigEndian.PutUint64(data[18:26], 44100<<44|1<<41|uint64(depth-1)<<36)
	return data
}

func TestMpvAudioHeaderReadsDeclaredWaveDepth(t *testing.T) {
	// 模拟带有奇数长度前置块的 32 位 WAV，其有效位深为 24 位。
	data := []byte("RIFF\x00\x00\x00\x00WAVEJUNK\x01\x00\x00\x00x\x00fmt \x28\x00\x00\x00")
	const extPCM = "\xfe\xff\x02\x00\x44\xac\x00\x00\x20\x62\x05\x00\x08\x00\x20\x00" +
		"\x16\x00\x18\x00\x03\x00\x00\x00\x01\x00\x00\x00\x00\x00\x10\x00\x80\x00\x00\xaa\x00\x38\x9b\x71"
	data = append(data, extPCM...)
	if _, done := inspectMpvAudioHeader(data[:len(data)-1]); done {
		t.Fatal("不完整的扩展格式块仍应等待")
	}
	if got, done := inspectMpvAudioHeader(data); !done || got != (mpvAudioHeader{codec: "pcm", depth: 24}) {
		t.Fatalf("WAV 位深 = %+v，完成 = %t", got, done)
	}
	data[len(data)-16] = 2 // 修改子格式，不能继续当作 PCM。
	if got, _ := inspectMpvAudioHeader(data); got.depth != 0 {
		t.Fatalf("非 PCM WAV 不应报告位深：%+v", got)
	}
}

func TestMpvAudioHeaderObservesOnlyBeginningOfAcceptedMedia(t *testing.T) {
	data := mpvTestFLACHeader(24)
	for _, tc := range []struct {
		name, contentRange string
		status, want       int
	}{
		{"整段响应", "", http.StatusOK, 24},
		{"从开头取范围", "bytes 0-41/100", http.StatusPartialContent, 24},
		{"从中间取范围", "bytes 50-91/100", http.StatusPartialContent, 0},
		{"上游错误", "", http.StatusNotFound, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			resource := new(mpvResource)
			response := httptest.NewRecorder()
			writer := &mpvMediaWriter{ResponseWriter: response, resource: resource}
			writer.Header().Set("Content-Range", tc.contentRange)
			writer.WriteHeader(tc.status)
			for _, chunk := range [][]byte{data[:3], data[3:19], data[19:]} {
				_, err := writer.Write(chunk)
				requireTestNoError(t, err)
			}
			var got int
			if header := resource.audioHeader.Load(); header != nil {
				got = header.depth
				if !header.matches("flac") || header.matches("aac") {
					t.Fatalf("FLAC 头部不应匹配 AAC 音轨：%+v", header)
				}
			}
			if got != tc.want || !bytes.Equal(response.Body.Bytes(), data) {
				t.Fatalf("位深 = %d，期望 %d；响应字节应保持不变", got, tc.want)
			}
		})
	}
}
