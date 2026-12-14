package main

import (
	"context"
	"math"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"
	"unsafe"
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
	want := "@heeq:lavfi=[volume@pre=-3dB:precision=double," +
		"equalizer@b0=f=31.25:g=6:t=q:w=1.5:precision=f64," +
		"bass@b1=f=80:g=-2:t=q:w=0.7:precision=f64," +
		"treble@b2=f=9000:g=3:t=q:w=0.9:precision=f64," +
		"equalizer@b3=f=1000:g=0:t=q:w=1:precision=f64," +
		"alimiter=limit=0.98:level=false:latency=true]"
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

func TestMpvEqualizerLiveUpdates(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx := t.Context()
		p := &MpvPlayback{checkOwner: func(ctx context.Context) error { return ctx.Err() }}
		s := &p.session
		s.handle, s.owner, s.runContext, s.loaded = 1, ctx, ctx, true
		s.snapshot = MpvSnapshot{Lifecycle: 1, Session: 1, SupportsEqualizer: true}
		var graphs, commands []string
		s.api = &mpvAPI{
			setPropertyString: func(_ uintptr, name, value string) int32 {
				if name == "af" {
					graphs = append(graphs, value)
				}
				return 0
			},
			command: func(_ uintptr, args **byte) int32 {
				if mpvString(*args) == "af-command" {
					a := unsafe.Slice(args, 5)
					commands = append(commands, mpvString(a[2])+" "+mpvString(a[3])+" "+mpvString(a[4]))
				}
				return 0
			},
			waitEvent: func(uintptr, float64) *mpvNativeEvent { return nil },
			getProperty: func(_ uintptr, name string, _ int32, out unsafe.Pointer) int32 {
				if name == "idle-active" {
					*(*int32)(out) = 1
				}
				return 0
			},
		}
		bands := []MpvEqualizerBand{{Type: "PK", Frequency: 1000, Q: math.Sqrt2}}
		set := func(gain, preamp float64) {
			bands[0].Gain = gain
			requireTestNoError(t, p.SetEqualizer(ctx, 1, bands, preamp))
		}
		wait := func() {
			time.Sleep(time.Second)
			synctest.Wait()
		}

		set(0, 0)
		set(6, 0)
		set(0.8, -0.4)
		wait()
		set(0, 0)
		wait()
		if len(graphs) != 1 || !slices.Equal(commands, []string{
			"volume -0.4dB volume@pre", "gain 0.4 equalizer@b0", "gain 0.8 equalizer@b0",
			"volume 0dB volume@pre", "gain 0.4 equalizer@b0", "gain 0 equalizer@b0",
		}) {
			t.Fatalf("跨零拖动重建了滤镜或应用了过时的目标: %v %v", graphs, commands)
		}

		set(3, 0)
		wait()
		requireTestNoError(t, p.Seek(ctx, 1, 1, 10))
		if len(graphs) != 2 || !strings.Contains(graphs[1], ":g=3:") {
			t.Fatalf("seek 前未持久化增益: %v", graphs)
		}
		s.seeking = false
		set(4, 0)
		before := len(commands)
		_, err := p.Stop(ctx, 1, 1)
		requireTestNoError(t, err)
		wait()
		if len(graphs) != 3 || !strings.Contains(graphs[2], ":g=4:") || len(commands) != before {
			t.Fatalf("换源时未保存最终目标或旧定时器未取消: %v %v", graphs, commands)
		}

		s.loaded = true
		set(8, 0)
		bands[0].Type = "LSC"
		set(2, -3)
		set(-2, 0)
		requireTestNoError(t, p.SetEqualizer(ctx, 1, nil, 0))
		wait()
		if len(graphs) != 5 || !strings.Contains(graphs[3], "bass@b0") || graphs[4] != "" || len(commands) != before {
			t.Fatalf("切换滤镜结构或关闭后仍有旧指令: %v %v", graphs, commands)
		}
	})
}
