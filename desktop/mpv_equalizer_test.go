package main

import (
	"math"
	"strings"
	"testing"
)

func TestMpvEqualizerGraph(t *testing.T) {
	bands := []MpvEqualizerBand{
		{Type: "PK", Frequency: 31.25, Gain: 6, Q: 1.5},
		{Type: "LSC", Frequency: 80, Gain: -2, Q: 0.7},
		{Type: "HSC", Frequency: 9000, Gain: 3, Q: 0.9},
		{Type: "PK", Frequency: 1000, Gain: 0, Q: 1},
	}
	graph, err := mpvEqualizerGraph(bands, -3)
	requireTestNoError(t, err)
	want := "lavfi=[volume=-3dB,equalizer=f=31.25:g=6:t=q:w=1.5,bass=f=80:g=-2:t=q:w=0.7,treble=f=9000:g=3:t=q:w=0.9,alimiter=limit=0.98:level=false:latency=true]"
	if graph != want {
		t.Fatalf("滤镜图 = %s", graph)
	}
	graph, err = mpvEqualizerGraph(nil, 0)
	requireTestNoError(t, err)
	if graph != "" {
		t.Fatalf("关闭时滤镜图不为空: %s", graph)
	}
	for _, invalid := range []MpvEqualizerBand{
		{Type: "unknown", Frequency: 1000, Gain: 1, Q: 1},
		{Type: "PK", Frequency: -1, Gain: 1, Q: 1},
		{Type: "PK", Frequency: 1000, Gain: math.NaN(), Q: 1},
		{Type: "PK", Frequency: 1000, Gain: 1, Q: 0},
	} {
		if _, err := mpvEqualizerGraph([]MpvEqualizerBand{invalid}, 0); err == nil || !strings.Contains(err.Error(), "invalid equalizer") {
			t.Fatalf("未拒绝无效参数 %+v: %v", invalid, err)
		}
	}
}
