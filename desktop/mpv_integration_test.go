package main

import (
	"context"
	"encoding/binary"
	"math"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

// 显式提供准备好的真实库才执行；合成样本与 ao=null 不访问真实设备或用户音源。
func mpvIntegrationLibrary(t *testing.T) *mpvAPI {
	t.Helper()
	libraryPath := os.Getenv("MPV_INTEGRATION_LIBRARY")
	if libraryPath == "" {
		t.Skip("未指定 MPV_INTEGRATION_LIBRARY，跳过真实 libmpv 隔离测试")
	}
	library := new(mpvLibrary)
	api, err := library.load(libraryPath)
	if err != nil {
		t.Fatal(err)
	}
	session := new(mpvSession)
	session.mu.Lock()
	if err := session.initializeLocked(t.Context(), api, "null"); err != nil {
		session.mu.Unlock()
		t.Fatalf("真实库不接受生产初始化选项: %v", err)
	}
	session.destroyLocked()
	session.mu.Unlock()
	return api
}

func checkMpvVolumeGainRange(t *testing.T, api *mpvAPI, handle uintptr) {
	t.Helper()
	for _, value := range []string{"-60", "60", "0"} {
		if err := mpvResult("volume-gain", api.setPropertyString(handle, "volume-gain", value)); err != nil {
			t.Fatalf("设置 %s dB: %v", value, err)
		}
	}
}

func TestMpvBundledLibraryNullAudio(t *testing.T) {
	api := mpvIntegrationLibrary(t)
	handle := api.create()
	if handle == 0 {
		t.Fatal("真实 libmpv 创建失败")
	}
	t.Cleanup(func() { api.terminateDestroy(handle) })
	// 缩短 null 后端默认的 200ms 模拟缓冲，使暂停 seek 的时钟误差低于验收容差。
	for key, value := range map[string]string{
		"config": "no", "load-scripts": "no", "video": "no", "audio-display": "no",
		"terminal": "no", "ao": "null", "ao-null-buffer": "0.05", "idle": "yes", "keep-open": "yes", "pause": "yes",
		"volume-gain-max": strconv.Itoa(mpvReplayGainLimit),
	} {
		if err := mpvResult(key, api.setOptionString(handle, key, value)); err != nil {
			t.Fatal(err)
		}
	}
	if err := mpvResult("initialize", api.initialize(handle)); err != nil {
		t.Fatal(err)
	}
	const sampleRate = 48000
	const pcmSize = sampleRate * 6 * 4
	wave := make([]byte, 44+pcmSize)
	copy(wave, "RIFF")
	binary.LittleEndian.PutUint32(wave[4:], 36+pcmSize)
	copy(wave[8:], "WAVEfmt ")
	binary.LittleEndian.PutUint32(wave[16:], 16)
	binary.LittleEndian.PutUint16(wave[20:], 1)
	binary.LittleEndian.PutUint16(wave[22:], 2)
	binary.LittleEndian.PutUint32(wave[24:], sampleRate)
	binary.LittleEndian.PutUint32(wave[28:], sampleRate*4)
	binary.LittleEndian.PutUint16(wave[32:], 4)
	binary.LittleEndian.PutUint16(wave[34:], 16)
	copy(wave[36:], "data")
	binary.LittleEndian.PutUint32(wave[40:], pcmSize)
	for index := range sampleRate * 6 {
		value := uint16(int16(math.Sin(float64(index)*2*math.Pi*440/sampleRate) * 1000))
		binary.LittleEndian.PutUint16(wave[44+index*4:], value)
		binary.LittleEndian.PutUint16(wave[46+index*4:], value)
	}
	sample := filepath.Join(t.TempDir(), "合成 sample.wav")
	if err := os.WriteFile(sample, wave, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := api.run(handle, "loadfile", sample); err != nil {
		t.Fatal(err)
	}
	wait := func(label string, condition func() bool) {
		t.Helper()
		deadline := time.Now().Add(8 * time.Second)
		for time.Now().Before(deadline) {
			if condition() {
				return
			}
			time.Sleep(10 * time.Millisecond)
		}
		position, positionErr := api.number(handle, "time-pos")
		duration, durationErr := api.number(handle, "duration")
		t.Logf("超时快照 position=%f (%v), duration=%f (%v)", position, positionErr, duration, durationErr)
		t.Fatalf("等待 %s 超时", label)
	}
	wait("合成音频载入", func() bool {
		duration, err := api.number(handle, "duration")
		return err == nil && duration > 5.5
	})
	checkMpvVolumeGainRange(t, api, handle)
	setPause := func(value string) {
		t.Helper()
		if err := mpvResult("pause", api.setPropertyString(handle, "pause", value)); err != nil {
			t.Fatal(err)
		}
	}
	setPause("no")
	wait("真实播放时钟前进", func() bool {
		position, err := api.number(handle, "time-pos")
		return err == nil && position > 0.3
	})
	setPause("yes")
	time.Sleep(100 * time.Millisecond)
	paused, err := api.number(handle, "time-pos")
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(200 * time.Millisecond)
	position, err := api.number(handle, "time-pos")
	if err != nil || math.Abs(position-paused) > 0.08 {
		t.Fatalf("暂停时钟不稳定: %f -> %f, %v", paused, position, err)
	}
	if err := api.run(handle, "seek", "3", "absolute+exact"); err != nil {
		t.Fatal(err)
	}
	wait("真实 seek", func() bool {
		position, err := api.number(handle, "time-pos")
		return err == nil && math.Abs(position-3) < 0.15
	})
	setPause("no")
	wait("seek 后恢复时钟", func() bool {
		position, err := api.number(handle, "time-pos")
		return err == nil && position > 3.3
	})
	if err := api.run(handle, "stop"); err != nil {
		t.Fatal(err)
	}
	t.Log("真实 libmpv API 2.6 加载/合成 WAV 时钟/暂停/seek/stop 通过；清理时销毁；ao=null 不代表可闻发声")
}

// 与生产相同的 initializeLocked / Load / mpvResource / NetworkGateway 链路。
func TestMpvBundledProductionGatewayContainers(t *testing.T) {
	api := mpvIntegrationLibrary(t)
	directory := t.TempDir()
	python, err := exec.LookPath("python3")
	if err != nil {
		python, err = exec.LookPath("python")
	}
	requireTestNoError(t, err)
	generate := exec.CommandContext(t.Context(), python, "-c", "import runpy,sys; from pathlib import Path; runpy.run_path('../scripts/mpv/audio_fixtures.py')['samples'](Path(sys.argv[1]))", directory)
	if output, err := generate.CombinedOutput(); err != nil {
		t.Fatalf("生成隔离样本: %v\n%s", err, output)
	}
	webm := filepath.Join(directory, "合成.webm")
	generate = exec.CommandContext(t.Context(), "ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=6", "-c:a", "libopus", webm)
	if output, err := generate.CombinedOutput(); err != nil {
		t.Fatalf("生成 WebM 音频: %v\n%s", err, output)
	}
	flac := filepath.Join(directory, "合成.flac")
	generate = exec.CommandContext(t.Context(), "ffmpeg", "-hide_banner", "-loglevel", "error", "-i", filepath.Join(directory, "合成 sample.wav"), "-c:a", "flac", flac)
	if output, err := generate.CombinedOutput(); err != nil {
		t.Fatalf("生成 FLAC 音频: %v\n%s", err, output)
	}
	upstream := httptest.NewServer(http.FileServer(http.Dir(directory)))
	t.Cleanup(upstream.Close)
	prefix, err := newDirectoryToken()
	requireTestNoError(t, err)
	gateway := &NetworkGateway{prefix: "/" + prefix, media: newDesktopGatewayClient()}
	server := httptest.NewUnstartedServer(http.HandlerFunc(gateway.serveHTTP))
	gateway.host = server.Listener.Addr().String()
	server.Start()
	t.Cleanup(server.Close)
	p := &MpvPlayback{checkOwner: func(ctx context.Context) error { return ctx.Err() }}
	p.createResource = func(ctx, owner context.Context, request MpvLoadRequest) (*mpvResource, error) {
		return mpvResources.create(ctx, owner, nil, gateway, request)
	}
	s := &p.session
	s.mu.Lock()
	err = s.initializeLocked(t.Context(), api, "null")
	lifecycle := s.snapshot.Lifecycle
	s.mu.Unlock()
	requireTestNoError(t, err)
	t.Cleanup(func() { s.mu.Lock(); s.destroyLocked(); s.mu.Unlock() })
	for _, fixture := range []struct {
		name  string
		start float64
	}{
		{"合成 sample.wav", 1.5}, {"合成.flac", 1.5}, {"合成.dsf", 0}, {"合成.dff", 0}, {"合成.webm", 0},
	} {
		t.Run(filepath.Ext(fixture.name), func(t *testing.T) {
			// owner context 与初始化一致；子测试的 context 不能冒充会话 owner。
			ctx := s.owner
			loaded, err := p.Load(ctx, lifecycle, MpvLoadRequest{
				URL:    server.URL + gateway.prefix + "/__proxy/" + upstream.URL + "/" + url.PathEscape(fixture.name),
				Format: strings.TrimPrefix(filepath.Ext(fixture.name), "."),
				Start:  fixture.start,
			})
			requireTestNoError(t, err)
			wait := func(label string, predicate func(MpvSnapshot) bool) {
				t.Helper()
				deadline := time.Now().Add(8 * time.Second)
				for time.Now().Before(deadline) {
					snapshot, err := p.Snapshot(ctx, lifecycle)
					requireTestNoError(t, err)
					if snapshot.Error != nil {
						t.Fatalf("%s: %+v", label, snapshot)
					}
					if predicate(snapshot) {
						return
					}
					time.Sleep(10 * time.Millisecond)
				}
				t.Fatalf("等待 %s 超时", label)
			}
			wait("暂停载入", func(value MpvSnapshot) bool { return value.State == "paused" && value.Duration > 5.5 })
			if fixture.start > 0 {
				// 等效于从整轨 CUE 的非首轨开始；验证引擎的文件起点 seek。
				wait("从文件中段开始", func(value MpvSnapshot) bool { return math.Abs(value.Position-fixture.start) < 0.3 })
			}
			requireTestNoError(t, p.Play(ctx, lifecycle, loaded.Session))
			wait("生产播放时钟", func(value MpvSnapshot) bool { return value.Position > fixture.start+0.3 })
			requireTestNoError(t, p.Pause(ctx, lifecycle, loaded.Session))
			requireTestNoError(t, p.Seek(ctx, lifecycle, loaded.Session, 3))
			wait("生产 seek", func(value MpvSnapshot) bool { return math.Abs(value.Position-3) < 0.3 })
			_, err = p.ClearSource(ctx, lifecycle, loaded.Session)
			requireTestNoError(t, err)
			t.Log("生产初始化/Load/受控网关/解码/播放/暂停/seek/释放通过；ao=null，不代表可闻发声")
		})
	}
}

func TestMpvBundledReloadAfterEOFAndHTTPFailure(t *testing.T) {
	api := mpvIntegrationLibrary(t)
	dir := t.TempDir()
	file := filepath.Join(dir, "song.mp3")
	generate := exec.CommandContext(t.Context(), "ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", file)
	if output, err := generate.CombinedOutput(); err != nil {
		t.Fatalf("生成合成 MP3: %v\n%s", err, output)
	}
	files, owner, epoch, ref := metadataTestService(t, dir)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/denied" {
			http.Error(w, "synthetic response body", http.StatusForbidden)
			return
		}
		http.ServeFile(w, r, file)
	}))
	t.Cleanup(upstream.Close)
	prefix, err := newDirectoryToken()
	requireTestNoError(t, err)
	gateway := &NetworkGateway{prefix: "/" + prefix, media: newDesktopGatewayClient()}
	server := httptest.NewUnstartedServer(http.HandlerFunc(gateway.serveHTTP))
	gateway.host = server.Listener.Addr().String()
	server.Start()
	t.Cleanup(server.Close)
	p := &MpvPlayback{checkOwner: func(ctx context.Context) error { return ctx.Err() }}
	p.createResource = func(ctx, owner context.Context, request MpvLoadRequest) (*mpvResource, error) {
		return mpvResources.create(ctx, owner, files, gateway, request)
	}
	s := &p.session
	s.mu.Lock()
	err = s.initializeLocked(owner, api, "null")
	lifecycle := s.snapshot.Lifecycle
	s.mu.Unlock()
	requireTestNoError(t, err)
	t.Cleanup(func() { s.mu.Lock(); s.destroyLocked(); s.mu.Unlock() })
	wait := func(t *testing.T, state MpvState, match func(MpvSnapshot) bool) MpvSnapshot {
		t.Helper()
		var snapshot MpvSnapshot
		deadline := time.Now().Add(8 * time.Second)
		for time.Now().Before(deadline) {
			var err error
			snapshot, err = p.Snapshot(owner, lifecycle)
			requireTestNoError(t, err)
			if snapshot.State == state && match(snapshot) {
				return snapshot
			}
			if snapshot.Error != nil {
				t.Fatalf("等待 %s 时原生播放失败: %v", state, snapshot.Error)
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Fatalf("等待 %s 超时: state=%s position=%f", state, snapshot.State, snapshot.Position)
		return MpvSnapshot{}
	}
	online := MpvLoadRequest{URL: server.URL + gateway.prefix + "/__proxy/" + upstream.URL + "/song.mp3", Format: "mp3"}
	for _, route := range []struct {
		name    string
		request MpvLoadRequest
	}{
		{"online", online},
		{"local", MpvLoadRequest{Format: "mp3", FileEpoch: epoch, LocalRef: &ref}},
	} {
		t.Run(route.name, func(t *testing.T) {
			var previous uint64
			for range 3 { // 首播 + 两次重开；生产配置 keep-open=no。
				loaded, err := p.Load(owner, lifecycle, route.request)
				requireTestNoError(t, err)
				if loaded.Session <= previous {
					t.Fatal("重开未切换到新音源代次")
				}
				previous = loaded.Session
				wait(t, MpvStatePaused, func(value MpvSnapshot) bool { return value.Duration > 0 && value.Position < 0.1 })
				requireTestNoError(t, p.Play(owner, lifecycle, loaded.Session))
				wait(t, MpvStatePlaying, func(value MpvSnapshot) bool { return value.Position > 0.1 })
				wait(t, MpvStateEnded, func(value MpvSnapshot) bool { return value.Session == loaded.Session })
			}
		})
	}
	t.Run("HTTP 403 then fresh URL", func(t *testing.T) {
		denied := MpvLoadRequest{URL: server.URL + gateway.prefix + "/__proxy/" + upstream.URL + "/denied?proof=synthetic", Format: "mp3"}
		_, err := p.Load(owner, lifecycle, denied)
		requireTestNoError(t, err)
		failure := wait(t, MpvStateError, func(MpvSnapshot) bool { return true }).Error
		if failure == nil || failure.Kind != MpvFailureNetwork || failure.Message != "HTTP 403 (libmpv -13)" {
			t.Fatalf("错误没有保留经网关确认的 HTTP 状态及 libmpv 码: %+v", failure)
		}
		loaded, err := p.Load(owner, lifecycle, online)
		requireTestNoError(t, err)
		requireTestNoError(t, p.Play(owner, lifecycle, loaded.Session))
		wait(t, MpvStatePlaying, func(value MpvSnapshot) bool { return value.Error == nil && value.Position > 0.1 })
	})
}

func TestMpvBundledEqualizerPCM(t *testing.T) {
	api := mpvIntegrationLibrary(t)
	dir := t.TempDir()
	input := filepath.Join(dir, "tone.wav")
	generate := exec.CommandContext(t.Context(), "ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=1000:sample_rate=48000:duration=1", input)
	if output, err := generate.CombinedOutput(); err != nil {
		t.Fatalf("生成测试音频: %v\n%s", err, output)
	}
	measure := func(output string, bands []MpvEqualizerBand) float64 {
		t.Helper()
		handle := api.create()
		if handle == 0 {
			t.Fatal("真实 libmpv 创建失败")
		}
		defer api.terminateDestroy(handle)
		for key, value := range map[string]string{
			"config": "no", "load-scripts": "no", "video": "no", "terminal": "no", "ao": "pcm",
			"ao-pcm-file": output, "ao-pcm-waveheader": "no", "audio-format": "s16", "audio-samplerate": "48000",
		} {
			requireTestNoError(t, mpvResult(key, api.setOptionString(handle, key, value)))
		}
		requireTestNoError(t, mpvResult("initialize", api.initialize(handle)))
		if !api.supportsEqualizer(handle) {
			t.Skip("指定的 libmpv 不含随包均衡器")
		}
		graph, err := mpvEqualizerGraph(bands, 0)
		requireTestNoError(t, err)
		requireTestNoError(t, mpvResult("af", api.setPropertyString(handle, "af", graph)))
		requireTestNoError(t, api.run(handle, "loadfile", input))
		deadline := time.Now().Add(8 * time.Second)
		for time.Now().Before(deadline) {
			event := api.waitEvent(handle, 0.05)
			if event != nil && event.id == 7 { // MPV_EVENT_END_FILE
				pcm, err := os.ReadFile(output)
				requireTestNoError(t, err)
				if len(pcm) < 48000 || len(pcm)%2 != 0 {
					t.Fatalf("PCM 输出长度异常: %d", len(pcm))
				}
				// 忽略开头和结尾，测量滤镜达到稳态后的增益。
				start, end := len(pcm)/4&^1, len(pcm)*3/4&^1
				var power float64
				for index := start; index < end; index += 2 {
					sample := float64(int16(binary.NativeEndian.Uint16(pcm[index:])))
					power += sample * sample
				}
				return power / float64((end-start)/2)
			}
		}
		t.Fatal("等待 PCM 输出超时")
		return 0
	}
	flat := measure(filepath.Join(dir, "flat.pcm"), nil)
	boost := measure(filepath.Join(dir, "boost.pcm"), []MpvEqualizerBand{{Type: "PK", Frequency: 1000, Gain: 6, Q: math.Sqrt2}})
	db := 10 * math.Log10(boost/flat)
	if !(math.Abs(db-6) < 0.05) {
		t.Fatalf("1 kHz 设为 +6 dB，实际增益 %f dB", db)
	}
	t.Logf("1 kHz 实测增益 %.3f dB", db)
}

func TestMpvBundledAC4Equalizer(t *testing.T) {
	input := os.Getenv("MPV_INTEGRATION_AC4_FILES")
	if input == "" {
		t.Skip("未指定 MPV_INTEGRATION_AC4_FILES，跳过 MP4 内 AC-4 验证")
	}
	tracks := filepath.SplitList(input)
	for _, track := range tracks {
		info, err := os.Stat(track)
		requireTestNoError(t, err)
		if !info.Mode().IsRegular() {
			t.Fatalf("AC-4 测试音频不是普通文件: %s", track)
		}
	}
	api := mpvIntegrationLibrary(t)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		index, err := strconv.Atoi(strings.TrimPrefix(r.URL.Path, "/"))
		if err != nil || index < 0 || index >= len(tracks) {
			http.NotFound(w, r)
			return
		}
		http.ServeFile(w, r, tracks[index])
	}))
	t.Cleanup(upstream.Close)
	prefix, err := newDirectoryToken()
	requireTestNoError(t, err)
	gateway := &NetworkGateway{prefix: "/" + prefix, media: newDesktopGatewayClient()}
	server := httptest.NewUnstartedServer(http.HandlerFunc(gateway.serveHTTP))
	gateway.host = server.Listener.Addr().String()
	server.Start()
	t.Cleanup(server.Close)
	p := &MpvPlayback{checkOwner: func(ctx context.Context) error { return ctx.Err() }}
	p.createResource = func(ctx, owner context.Context, request MpvLoadRequest) (*mpvResource, error) {
		return mpvResources.create(ctx, owner, nil, gateway, request)
	}
	ctx := t.Context()
	s := &p.session
	s.mu.Lock()
	err = s.initializeLocked(ctx, api, "null")
	initial := s.snapshot
	s.mu.Unlock()
	requireTestNoError(t, err)
	t.Cleanup(func() { s.mu.Lock(); s.destroyLocked(); s.mu.Unlock() })
	if !initial.SupportsEqualizer {
		t.Fatal("AC-4 候选库未报告均衡器能力")
	}
	wait := func(session uint64, match func(MpvSnapshot) bool) MpvSnapshot {
		t.Helper()
		var snapshot MpvSnapshot
		deadline := time.Now().Add(8 * time.Second)
		for time.Now().Before(deadline) {
			snapshot, err = p.Snapshot(ctx, initial.Lifecycle)
			requireTestNoError(t, err)
			if snapshot.Session == session && snapshot.Error != nil {
				t.Fatalf("AC-4 播放失败: %v", snapshot.Error)
			}
			if snapshot.Session == session && match(snapshot) {
				return snapshot
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Fatalf("AC-4 播放超时: %+v", snapshot)
		return MpvSnapshot{}
	}
	bands := []MpvEqualizerBand{{Type: "PK", Frequency: 1000, Gain: 6, Q: math.Sqrt2}}
	requireTestNoError(t, p.SetEqualizer(ctx, initial.Lifecycle, bands, -3))
	var session uint64
	for index := range tracks {
		loaded, err := p.Load(ctx, initial.Lifecycle, MpvLoadRequest{
			URL: server.URL + gateway.prefix + "/__proxy/" + upstream.URL + "/" + strconv.Itoa(index), Format: "mp4",
		})
		requireTestNoError(t, err)
		if loaded.Session <= session {
			t.Fatal("切歌未切换到新音源代次")
		}
		session = loaded.Session
		ready := wait(session, func(v MpvSnapshot) bool { return v.State == MpvStatePaused && v.Duration > 1 })
		requireTestNoError(t, p.Play(ctx, initial.Lifecycle, session))
		wait(session, func(v MpvSnapshot) bool { return v.State == MpvStatePlaying && v.Position > 0.15 })
		seek := ready.Duration / 2
		requireTestNoError(t, p.Seek(ctx, initial.Lifecycle, session, seek))
		wait(session, func(v MpvSnapshot) bool {
			return v.State == MpvStatePlaying && v.Position > seek && v.Position-seek < 0.25
		})
	}
	requireTestNoError(t, p.SetEqualizer(ctx, initial.Lifecycle, nil, 0))
	last := wait(session, func(v MpvSnapshot) bool { return v.State == MpvStatePlaying })
	requireTestNoError(t, p.Seek(ctx, initial.Lifecycle, session, last.Duration-0.5))
	wait(session, func(v MpvSnapshot) bool { return v.State == MpvStateEnded })
}
