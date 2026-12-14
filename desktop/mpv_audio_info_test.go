package main

import (
	"testing"
	"unsafe"
)

func TestMpvAudioInfoReportsLateHeaderWhilePaused(t *testing.T) {
	resource := new(mpvResource)
	initial := &MpvAudioInfo{Codec: "flac", BitrateKbps: 1000, SampleRateHz: 44100}
	var events []MpvEvent
	session := &mpvSession{
		resource: resource,
		snapshot: MpvSnapshot{State: MpvStatePaused, AudioInfo: initial},
		emit:     func(event MpvEvent) { events = append(events, event) },
	}
	resource.audioHeader.Store(&mpvAudioHeader{codec: "flac", depth: 24})
	session.pollAudioInfoLocked()
	session.pollAudioInfoLocked()
	if len(events) != 1 || events[0].Type != MpvEventAudioInfoChange ||
		events[0].Snapshot.AudioInfo.BitsPerSample != 24 || initial.BitsPerSample != 0 {
		t.Fatalf("应只发布一次位深变更，且不改写原快照：事件 %+v，原快照 %+v", events, initial)
	}
}

func TestMpvAudioInfoPrefersDemuxBitrateAndFallsBackToStablePacketSamples(t *testing.T) {
	var average float64
	packet := float64(256_000)
	api := &mpvAPI{getProperty: func(_ uintptr, property string, _ int32, output unsafe.Pointer) int32 {
		switch property {
		case "current-tracks/audio/demux-bitrate":
			*(*float64)(output) = average
		case "audio-bitrate":
			*(*float64)(output) = packet
		default:
			return -11
		}
		return 0
	}}
	session := &mpvSession{api: api, snapshot: MpvSnapshot{AudioInfo: &MpvAudioInfo{Codec: "aac"}}}
	for i, sample := range []float64{192_000, 260_000, 250_000} {
		session.audioProbe.reads = i + 1
		packet = sample
		if session.readAudioInfoLocked() {
			t.Fatalf("第 %d 个样本不应产生稳定估算", i+1)
		}
	}
	session.audioProbe.reads++
	packet = 258_000
	if !session.readAudioInfoLocked() || *session.snapshot.AudioInfo != (MpvAudioInfo{
		Codec: "aac", BitrateKbps: 256, Approximate: true,
	}) {
		t.Fatalf("包级估算错误：%+v", session.snapshot.AudioInfo)
	}
	old := session.snapshot.AudioInfo
	average = 253_500
	if !session.readAudioInfoLocked() || *session.snapshot.AudioInfo != (MpvAudioInfo{
		Codec: "aac", BitrateKbps: 254,
	}) || !old.Approximate {
		t.Fatalf("未优先采用音轨平均码率，或改写了原快照：新 %+v，旧 %+v", session.snapshot.AudioInfo, old)
	}
}
