package main

import (
	"math"
	"time"
)

type mpvAudioProbe struct {
	next    time.Time
	reads   int
	samples [3]int
}

const mpvAudioProbeLimit = 10

func (s *mpvSession) pollAudioInfoLocked() {
	if info := s.snapshot.AudioInfo; info != nil && s.hasNewAudioFormatLocked(info) {
		if s.readAudioInfoLocked() {
			s.emitLocked(MpvEventAudioInfoChange)
		}
	}
	if s.snapshot.State != MpvStatePlaying || s.seeking || s.audioProbe.reads >= mpvAudioProbeLimit {
		return
	}
	if info := s.snapshot.AudioInfo; info != nil && info.Codec != "" && info.BitrateKbps > 0 {
		return
	}
	now := time.Now()
	if now.Before(s.audioProbe.next) {
		return
	}
	s.audioProbe.next = now.Add(time.Second)
	s.audioProbe.reads++
	if s.readAudioInfoLocked() {
		s.emitLocked(MpvEventAudioInfoChange)
	}
}

func (s *mpvSession) readAudioInfoLocked() bool {
	var info MpvAudioInfo
	if previous := s.snapshot.AudioInfo; previous != nil {
		info = *previous
	}
	if info.Codec == "" {
		info.Codec = s.api.text(s.handle, "current-tracks/audio/codec")
	}
	if info.SampleRateHz == 0 {
		info.SampleRateHz = s.snapshot.SampleRate
		if rate, err := s.api.number(s.handle, "current-tracks/audio/demux-samplerate"); err == nil && rate >= 1 && rate <= math.MaxInt32 {
			info.SampleRateHz = int(rate)
		}
	}
	info.BitsPerSample = s.audioDepthLocked(info.Codec)
	if info.BitrateKbps == 0 || info.Approximate {
		if average := s.audioBitrateKbpsLocked("current-tracks/audio/demux-bitrate"); average > 0 {
			info.BitrateKbps, info.Approximate = average, false
		} else if info.BitrateKbps == 0 && s.audioProbe.reads > 0 {
			info.BitrateKbps = s.audioProbe.sample(s.audioBitrateKbpsLocked("audio-bitrate"))
			info.Approximate = info.BitrateKbps > 0
		}
	}
	if info == (MpvAudioInfo{}) || s.snapshot.AudioInfo != nil && *s.snapshot.AudioInfo == info {
		return false
	}
	// 事件队列里的快照仍可能引用上一份数据，不得就地改写。
	s.snapshot.AudioInfo = &info
	return true
}

func (s *mpvSession) hasNewAudioFormatLocked(info *MpvAudioInfo) bool {
	return info.BitsPerSample == 0 && s.audioDepthLocked(info.Codec) > 0 ||
		info.SampleRateHz == 0 && s.snapshot.SampleRate > 0
}

func (s *mpvSession) audioDepthLocked(codec string) int {
	if s.resource != nil {
		if header := s.resource.audioHeader.Load(); header.matches(codec) {
			return header.depth
		}
	}
	return 0
}

func (s *mpvSession) audioBitrateKbpsLocked(property string) int {
	value, err := s.api.number(s.handle, property)
	// 上限仅用于排除无法安全转换的属性值。
	if err != nil || math.IsNaN(value) || value < 500 || value/1000 >= math.MaxInt32 {
		return 0
	}
	return int(math.Round(value / 1000))
}

func (probe *mpvAudioProbe) sample(kbps int) int {
	a, b := probe.samples[1], probe.samples[2]
	probe.samples = [3]int{a, b, kbps}
	low, high := min(a, b, kbps), max(a, b, kbps)
	if low == 0 || float64(high) > float64(low)*1.2 {
		return 0
	}
	return int(math.Round((float64(a) + float64(b) + float64(kbps)) / 3))
}
