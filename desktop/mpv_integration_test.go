package main

import (
	"context"
	"encoding/binary"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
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

func checkMpvPCMAudioInfo(t *testing.T, api *mpvAPI, handle uintptr, sampleRate int, wait func(string, func() bool)) {
	t.Helper()
	probe := &mpvSession{api: api, handle: handle}
	wait("真实音轨元数据", func() bool {
		probe.syncSampleRateLocked()
		probe.readAudioInfoLocked()
		info := probe.snapshot.AudioInfo
		return info != nil && info.Codec != "" && info.SampleRateHz > 0 && info.BitrateKbps > 0
	})
	if got, want := *probe.snapshot.AudioInfo, (MpvAudioInfo{
		Codec: "pcm_s16le", SampleRateHz: sampleRate, BitrateKbps: sampleRate * 32 / 1000,
	}); got != want {
		t.Fatalf("真实音轨元数据 = %+v，期望 %+v", got, want)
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
	checkMpvPCMAudioInfo(t, api, handle, sampleRate, wait)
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

func serveMpvMixTracks(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	for i, frequency := range []string{"330", "440"} {
		generate := exec.CommandContext(t.Context(), "ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi",
			"-i", "sine=frequency="+frequency+":sample_rate=48000:duration=12", "-af", "volume=0.05", filepath.Join(dir, strconv.Itoa(i)+".wav"))
		if output, err := generate.CombinedOutput(); err != nil {
			t.Fatalf("生成混音音源: %v\n%s", err, output)
		}
	}
	upstream := httptest.NewServer(http.FileServer(http.Dir(dir)))
	t.Cleanup(upstream.Close)
	return upstream.URL
}

// 与生产相同的 initializeLocked / Load / mpvResource / NetworkGateway 链路。
func TestMpvBundledAutoMix(t *testing.T) {
	api := mpvIntegrationLibrary(t)
	ctx := t.Context()
	ao := os.Getenv("MPV_INTEGRATION_MIX_AO")
	if ao == "" {
		ao = "null"
	}
	upstreamURL := serveMpvMixTracks(t)
	token, err := newDirectoryToken()
	requireTestNoError(t, err)
	gateway := &NetworkGateway{prefix: "/" + token, media: newDesktopGatewayClient()}
	server := httptest.NewUnstartedServer(http.HandlerFunc(gateway.serveHTTP))
	gateway.host = server.Listener.Addr().String()
	server.Start()
	t.Cleanup(server.Close)
	p := &MpvPlayback{
		alternate:  &MpvPlayback{session: mpvSession{snapshot: MpvSnapshot{Lifecycle: 1}}},
		checkOwner: func(ctx context.Context) error { return ctx.Err() },
		createResource: func(ctx, owner context.Context, request MpvLoadRequest) (*mpvResource, error) {
			return mpvResources.create(ctx, owner, nil, gateway, request)
		},
	}
	var refs [2]MpvDeckRef
	read := func(i int) MpvSnapshot {
		value, err := p.Snapshot(ctx, refs[i].Lifecycle)
		requireTestNoError(t, err)
		if value.Error != nil {
			t.Fatalf("音轨 %d: %+v", i, value.Error)
		}
		return value
	}
	wait := func(label string, ready func() bool) {
		t.Helper()
		deadline := time.Now().Add(12 * time.Second)
		for time.Now().Before(deadline) {
			if ready() {
				return
			}
			time.Sleep(20 * time.Millisecond)
		}
		t.Fatalf("等待 %s 超时", label)
	}
	for i, s := range []*mpvSession{&p.session, &p.alternate.session} {
		s.mu.Lock()
		err := s.initializeLocked(ctx, api, ao)
		lifecycle := s.snapshot.Lifecycle
		s.mu.Unlock()
		requireTestNoError(t, err)
		t.Cleanup(func() { s.mu.Lock(); s.destroyLocked(); s.mu.Unlock() })
		if i == 1 {
			requireTestNoError(t, p.SetMixMuted(ctx, MpvDeckRef{Lifecycle: lifecycle}, true))
		}
		loaded, err := p.Load(ctx, lifecycle, MpvLoadRequest{
			URL: server.URL + gateway.prefix + "/__proxy/" + upstreamURL + "/" + strconv.Itoa(i) + ".wav", Format: "wav",
		})
		requireTestNoError(t, err)
		refs[i] = MpvDeckRef{Lifecycle: lifecycle, Session: loaded.Session}
		wait("静音预载", func() bool { return read(i).State == "paused" && read(i).Duration > 11 })
		requireTestNoError(t, p.SetVolume(ctx, lifecycle, loaded.Session, 0.25))
	}
	gain := func(i int) float64 {
		s := p.deckSession(refs[i].Lifecycle)
		s.mu.Lock()
		defer s.mu.Unlock()
		volume, err := api.number(s.handle, "volume")
		requireTestNoError(t, err)
		gain := volume / 100
		return gain * gain * gain
	}
	if gain(1) != 0 {
		t.Fatal("预载音轨未静音")
	}
	for _, ref := range refs {
		requireTestNoError(t, p.Play(ctx, ref.Lifecycle, ref.Session))
	}
	wait("两个输出同时播放", func() bool { return read(0).Position > 0.1 && read(1).Position > 0.1 })
	incomingSpectrum := captureMpvMixSpectrumAttenuation(&p.alternate.session)
	requireTestNoError(t, p.StartMixFade(ctx, refs[0], refs[1], 9, true))
	requireTestNoError(t, p.SetSpectrumDemand(ctx, refs[1].Lifecycle, true))
	requireMpvEarlyMixSpectrum(t, incomingSpectrum)
	hasBassSwap := func() bool {
		s := p.deckSession(refs[0].Lifecycle)
		s.mu.Lock()
		defer s.mu.Unlock()
		return s.mixFade != nil && s.mixFade.bassSwap
	}
	if !hasBassSwap() {
		t.Fatal("未建立低频交换滤镜")
	}
	wait("两个音轨同时有增益", func() bool { return gain(0) < 0.22 && gain(1) > 0.03 })
	if !hasBassSwap() {
		t.Fatal("低频交换未能持续执行")
	}
	wait("淡化结束", func() bool { return read(0).State == "paused" && gain(0) == 0 && math.Abs(gain(1)-0.25) < 0.001 })
	if read(1).State != "playing" || read(1).Position < 9 || read(1).Volume != 0.25 {
		t.Fatalf("接续曲目时钟或音量错误: %+v", read(1))
	}
	t.Logf("%s 输出完成 9 秒淡化，接续曲进度 %.2fs", ao, read(1).Position)
}

func captureMpvMixSpectrumAttenuation(s *mpvSession) <-chan float64 {
	frames := make(chan float64, 1)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.emit = func(event MpvEvent) {
		if len(event.Spectrum) > 0 && slices.Max(event.Spectrum) > 0 {
			select {
			case frames <- s.mixAttenuation:
			default:
			}
		}
	}
	return frames
}

func requireMpvEarlyMixSpectrum(t *testing.T, frames <-chan float64) {
	t.Helper()
	select {
	case attenuation := <-frames:
		if attenuation < 0.5 {
			t.Fatalf("接续曲首帧频谱来得太晚：淡入增益已达 %.3f", 1-attenuation)
		}
	case <-time.After(12 * time.Second):
		t.Fatal("等待接续曲首帧频谱超时")
	}
}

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
	generate = exec.CommandContext(t.Context(), "ffmpeg", "-hide_banner", "-loglevel", "error", "-i", filepath.Join(directory, "合成 sample.wav"), "-c:a", "flac", "-sample_fmt", "s32", "-bits_per_raw_sample", "24", flac)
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
		depth int
	}{
		{"合成 sample.wav", 1.5, 16}, {"合成.flac", 1.5, 24}, {"合成.dsf", 0, 0}, {"合成.dff", 0, 0}, {"合成.webm", 0, 0},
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
			if fixture.depth > 0 {
				wait("在线源文件位深", func(value MpvSnapshot) bool {
					return value.AudioInfo != nil && value.AudioInfo.BitsPerSample == fixture.depth
				})
			}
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

func mpvTestTone(t *testing.T, frequency, amplitude float64, sampleRate, seconds int) string {
	t.Helper()
	input := filepath.Join(t.TempDir(), "tone.wav")
	source := fmt.Sprintf("aevalsrc=%g*sin(2*PI*%g*t):s=%d:d=%d", amplitude, frequency, sampleRate, seconds)
	generate := exec.CommandContext(t.Context(), "ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", source, "-c:a", "pcm_s16le", input)
	if log, err := generate.CombinedOutput(); err != nil {
		t.Fatalf("生成测试音频: %v\n%s", err, log)
	}
	return input
}

func newMpvPCMPlayback(t *testing.T, api *mpvAPI, output string) *MpvPlayback {
	t.Helper()
	handle := api.create()
	if handle == 0 {
		t.Fatal("真实 libmpv 创建失败")
	}
	p := &MpvPlayback{checkOwner: func(ctx context.Context) error { return ctx.Err() }}
	s := &p.session
	s.api, s.handle, s.owner, s.runContext = api, handle, t.Context(), t.Context()
	t.Cleanup(func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		s.destroyLocked()
	})
	for key, value := range map[string]string{
		"config": "no", "load-scripts": "no", "video": "no", "terminal": "no", "ao": "pcm",
		"ao-pcm-file": output, "ao-pcm-waveheader": "no", "audio-format": "s16", "audio-samplerate": "48000",
		"replaygain": "no", "volume-gain": "0", "cache": "no", "cache-pause": "no",
		"stream-buffer-size": "4096", "demuxer-lavf-analyzeduration": "0.1", "demuxer-lavf-probesize": "2048",
	} {
		requireTestNoError(t, mpvResult(key, api.setOptionString(handle, key, value)))
	}
	requireTestNoError(t, mpvResult("initialize", api.initialize(handle)))
	s.snapshot = MpvSnapshot{Lifecycle: 1, Session: 1, SupportsEqualizer: api.supportsEqualizer(handle)}
	return p
}

func finishMpvPCM(t *testing.T, p *MpvPlayback, output string) []float64 {
	t.Helper()
	s := &p.session
	deadline := time.Now().Add(8 * time.Second)
	for {
		if time.Now().After(deadline) {
			t.Fatal("等待 PCM 输出超时")
		}
		if event := s.api.waitEvent(s.handle, 0.05); event != nil && event.id == 7 { // MPV_EVENT_END_FILE
			break
		}
	}
	s.mu.Lock()
	s.destroyLocked()
	s.mu.Unlock()
	pcm, err := os.ReadFile(output)
	requireTestNoError(t, err)
	if len(pcm)%2 != 0 {
		t.Fatalf("PCM 输出长度异常: %d", len(pcm))
	}
	samples := make([]float64, len(pcm)/2)
	for i := range samples {
		samples[i] = float64(int16(binary.NativeEndian.Uint16(pcm[2*i:]))) / 32768
	}
	return samples
}

// 通过生产接口设置音量和均衡器，再读取实际输出的单声道 S16 PCM。
func mpvTonePCM(t *testing.T, api *mpvAPI, frequency, amplitude, volume float64, bands []MpvEqualizerBand) []float64 {
	t.Helper()
	input := mpvTestTone(t, frequency, amplitude, 48000, 1)
	output := filepath.Join(t.TempDir(), "out.pcm")
	p := newMpvPCMPlayback(t, api, output)
	s, ctx := &p.session, t.Context()
	requireTestNoError(t, p.SetVolume(ctx, 1, 1, volume))
	if s.snapshot.Volume != volume {
		t.Fatalf("用户音量 %v 被改写为 %v", volume, s.snapshot.Volume)
	}
	if bands != nil {
		if !s.snapshot.SupportsEqualizer {
			t.Skip("指定的 libmpv 不含随包均衡器")
		}
		requireTestNoError(t, p.SetEqualizer(ctx, 1, bands, 0))
	}
	requireTestNoError(t, api.run(s.handle, "loadfile", input))
	samples := finishMpvPCM(t, p, output)
	// 截取稳态的 24576 个采样点，恰好包含 32 个 62.5 Hz 或 512 个 1 kHz 周期。
	const start, count = 12288, 24576
	if len(samples) < start+count {
		t.Fatalf("PCM 输出长度异常: %d", len(samples))
	}
	return samples[start : start+count]
}

func mpvToneAmplitude(samples []float64) float64 {
	var power float64
	for _, sample := range samples {
		power += sample * sample
	}
	return math.Sqrt(2 * power / float64(len(samples)))
}

func TestMpvBundledVolumePCM(t *testing.T) {
	api := mpvIntegrationLibrary(t)
	for _, volume := range []float64{0, 0.5, 1} {
		samples := mpvTonePCM(t, api, 1000, 0.125, volume, nil)
		gain := mpvToneAmplitude(samples) / 0.125
		t.Logf("音量 %.0f%%，振幅比 %.5f", volume*100, gain)
		if math.Abs(gain-volume) > 0.001 {
			t.Errorf("预期线性增益 %.3f，实际 %.5f", volume, gain)
		}
	}
}

func TestMpvBundledEqualizerPCM(t *testing.T) {
	api := mpvIntegrationLibrary(t)
	bands := []MpvEqualizerBand{{Type: "PK", Frequency: 1000, Gain: 6, Q: math.Sqrt2}}
	flat := mpvTonePCM(t, api, 1000, 0.125, 1, nil)
	boost := mpvTonePCM(t, api, 1000, 0.125, 1, bands)
	db := 20 * math.Log10(mpvToneAmplitude(boost)/mpvToneAmplitude(flat))
	if !(math.Abs(db-6) < 0.05) {
		t.Fatalf("1 kHz 设为 +6 dB，实际增益 %f dB", db)
	}
	t.Logf("1 kHz 实测增益 %.3f dB", db)
}

func TestMpvBundledEqualizerSampleRatePCM(t *testing.T) {
	api := mpvIntegrationLibrary(t)
	input := mpvTestTone(t, 18000, 0.125, 44100, 1)
	measure := func(gain float64) float64 {
		t.Helper()
		output := filepath.Join(t.TempDir(), "out.pcm")
		p := newMpvPCMPlayback(t, api, output)
		s := &p.session
		bands := []MpvEqualizerBand{{Type: "PK", Frequency: 16000, Gain: gain, Q: math.Sqrt2}}
		requireTestNoError(t, p.SetEqualizer(t.Context(), 1, bands, 0))
		// ao=pcm 可能在第一次轮询前就已播完，保留滤镜链直到读取完输入和输出格式。
		requireTestNoError(t, mpvResult("keep-open", api.setPropertyString(s.handle, "keep-open", "yes")))
		ctx, cancel := context.WithCancel(t.Context())
		s.resource = &mpvResource{ctx: ctx, cancel: cancel}
		requireTestNoError(t, api.run(s.handle, "loadfile", input))
		deadline := time.Now().Add(5 * time.Second)
		for {
			s.drainLocked(true)
			outRate, err := api.number(s.handle, "audio-out-params/samplerate")
			if s.snapshot.SampleRate == 44100 && outRate == 48000 && err == nil {
				break
			}
			if time.Now().After(deadline) {
				t.Fatalf("滤镜输入 %d Hz，输出 %.0f Hz (%v)", s.snapshot.SampleRate, outRate, err)
			}
			time.Sleep(10 * time.Millisecond)
		}
		requireTestNoError(t, mpvResult("keep-open", api.setPropertyString(s.handle, "keep-open", "no")))
		samples := finishMpvPCM(t, p, output)
		if len(samples) < 36000 {
			t.Fatalf("PCM 输出长度异常: %d", len(samples))
		}
		return mpvToneAmplitude(samples[12000:36000])
	}
	// 16 kHz 加 12 dB，18 kHz 的响应在 44.1 kHz 下为 +4.74 dB，48 kHz 下为 +6.23 dB。
	db := 20 * math.Log10(measure(12)/measure(0))
	t.Logf("滤镜输入 44100 Hz，输出 48000 Hz，18 kHz 实测增益 %.3f dB", db)
	if !(math.Abs(db-4.740) < 0.05) {
		t.Fatalf("输出频响与滤镜采样率不符: %.3f dB", db)
	}
}

func TestMpvBundledEqualizerBassPCM(t *testing.T) {
	api := mpvIntegrationLibrary(t)
	// 与 equalizerPresets.ts 的 fullbass 一致，不能只测两个提升的频段。
	var bands []MpvEqualizerBand
	for i, gain := range []float64{-8, 9.6, 9.6, 5.6, 1.6, -4, -8, -10.4, -11.2, -11.2} {
		bands = append(bands, MpvEqualizerBand{Type: "PK", Frequency: math.Ldexp(31.25, i), Gain: gain, Q: math.Sqrt2})
	}
	quiet := mpvTonePCM(t, api, 62.5, 0.04, 1, bands)
	gain := 20 * math.Log10(mpvToneAmplitude(quiet)/0.04)
	if !(math.Abs(gain-10.17) < 0.05) {
		t.Errorf("未触发限幅时的低音增益异常: %.3f dB", gain)
	}
	samples := mpvTonePCM(t, api, 62.5, 0.4, 1, bands)
	var peak, fundamental, harmonics float64
	for _, sample := range samples {
		peak = max(peak, math.Abs(sample))
	}
	// 整周期窗口内投影到基频及第 2–10 次谐波，分别累加功率。
	for k := 1; k <= 10; k++ {
		var re, im float64
		for i, sample := range samples {
			sin, cos := math.Sincos(2 * math.Pi * 62.5 * float64(k*i) / 48000)
			re += sample * cos
			im += sample * sin
		}
		power := re*re + im*im
		if k == 1 {
			fundamental = power
		} else {
			harmonics += power
		}
	}
	thd := math.Sqrt(harmonics / fundamental)
	t.Logf("62.5 Hz 小信号增益 %.3f dB，限幅后峰值 %.5f，THD %.3f%%", gain, peak, thd*100)
	if !(peak > 0.97 && peak < 0.981 && thd < 0.01) {
		t.Fatal("低音增强的限幅峰值或谐波失真异常")
	}
}

// ao=pcm 不受声卡时钟约束。先送入两秒供探测，再按实时速率喂入，
// 确保拖动发生在滤镜真正处理音频时，而不是渲染完成之后。
func TestMpvBundledEqualizerDragPCM(t *testing.T) {
	api := mpvIntegrationLibrary(t)
	data, err := os.ReadFile(mpvTestTone(t, 1000, 0.125, 48000, 6))
	requireTestNoError(t, err)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "audio/wav")
		w.Header().Set("Content-Length", strconv.Itoa(len(data)))
		const bytesPerSecond = 48000 * 2
		const chunk = bytesPerSecond / 100
		start := time.Now()
		for i := 0; i < len(data); i += chunk {
			if i >= 2*bytesPerSecond && i < 5*bytesPerSecond {
				offset := time.Duration(i-2*bytesPerSecond) * time.Second / bytesPerSecond
				time.Sleep(time.Until(start.Add(offset)))
			}
			if _, err := w.Write(data[i:min(i+chunk, len(data))]); err != nil {
				return
			}
		}
	}))
	defer server.Close()
	output := filepath.Join(t.TempDir(), "drag.pcm")
	p := newMpvPCMPlayback(t, api, output)
	s := &p.session
	if !s.snapshot.SupportsEqualizer {
		t.Skip("指定的 libmpv 不含随包均衡器")
	}
	bands := make([]MpvEqualizerBand, 10)
	for i := range bands {
		bands[i] = MpvEqualizerBand{Type: "PK", Frequency: math.Ldexp(31.25, i), Q: math.Sqrt2}
	}
	requireTestNoError(t, p.SetEqualizer(t.Context(), 1, bands, 0))
	requireTestNoError(t, api.run(s.handle, "loadfile", server.URL+"/tone.wav"))
	deadline := time.Now().Add(5 * time.Second)
	for {
		if time.Now().After(deadline) {
			t.Fatal("等待 PCM 播放开始超时")
		}
		if event := api.waitEvent(s.handle, 0.05); event != nil && event.id == 21 {
			break
		}
	}
	s.loaded = true
	setGain := func(gain float64) {
		t.Helper()
		bands[5].Gain = gain
		requireTestNoError(t, p.SetEqualizer(t.Context(), 1, bands, 0))
	}
	// 快速反向拖动，前一次尚未到达的目标应被后一次打断。
	setGain(-12)
	time.Sleep(100 * time.Millisecond)
	setGain(12)
	time.Sleep(1200 * time.Millisecond)
	setGain(0)
	samples := finishMpvPCM(t, p, output)
	if len(samples) != 6*48000 {
		t.Fatalf("拖动造成丢样或重复: %d", len(samples))
	}
	// 1 kHz 正弦在 +12 dB 时，二阶差分峰值约为 0.0085；相位断裂会产生尖峰。
	var curvature, peak float64
	for i := 1; i < len(samples)-1; i++ {
		curvature = max(curvature, math.Abs(samples[i-1]-2*samples[i]+samples[i+1]))
		peak = max(peak, math.Abs(samples[i]))
	}
	boost := 20 * math.Log10(peak/0.125)
	tail := 20 * math.Log10(mpvToneAmplitude(samples[len(samples)-24000:])/0.125)
	// 仅检查连续性抓不到一次性跳到目标的情况，再比较相邻 1 ms 整周期的电平。
	var delta, last float64
	for i := 48000; i < len(samples)-48; i += 48 {
		level := 20 * math.Log10(mpvToneAmplitude(samples[i:i+48])/0.125)
		delta = max(delta, math.Abs(level-last))
		last = level
	}
	t.Logf("拖动峰值 %.3f dB，回零 %.3f dB，二阶差分峰值 %.5f，最大电平变化 %.3f dB/ms", boost, tail, curvature, delta)
	if !(math.Abs(boost-12) < 0.05 && math.Abs(tail) < 0.05 && curvature < 0.02 && delta < 3) {
		t.Fatal("均衡器拖动增益或波形连续性异常")
	}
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
		return waitMpvAC4Snapshot(t, p, initial.Lifecycle, session, match)
	}
	bands := []MpvEqualizerBand{{Type: "PK", Frequency: 1000, Gain: 6, Q: math.Sqrt2}}
	requireTestNoError(t, p.SetEqualizer(ctx, initial.Lifecycle, bands, -3))
	spectrumEvents := make(chan MpvEvent, 32)
	s.mu.Lock()
	s.emit = func(event MpvEvent) {
		if event.Type == "timeupdate" && event.Snapshot.State == MpvStatePlaying {
			select {
			case spectrumEvents <- event:
			default:
			}
		}
	}
	s.mu.Unlock()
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
		playing := wait(session, func(v MpvSnapshot) bool { return v.State == MpvStatePlaying && v.Position > 0.15 })
		requireMpvAC4Spectrum(t, spectrumEvents, playing, false)
		requireTestNoError(t, p.SetSpectrumDemand(ctx, initial.Lifecycle, true))
		requireMpvAC4Spectrum(t, spectrumEvents, playing, true)
		requireTestNoError(t, p.SetSpectrumDemand(ctx, initial.Lifecycle, false))
		reset, err := p.Snapshot(ctx, initial.Lifecycle)
		requireTestNoError(t, err)
		requireMpvAC4Spectrum(t, spectrumEvents, reset, false)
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

func waitMpvAC4Snapshot(t *testing.T, p *MpvPlayback, lifecycle, session uint64, match func(MpvSnapshot) bool) MpvSnapshot {
	t.Helper()
	var snapshot MpvSnapshot
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		var err error
		snapshot, err = p.Snapshot(t.Context(), lifecycle)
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

func requireMpvAC4Spectrum(t *testing.T, events <-chan MpvEvent, after MpvSnapshot, enabled bool) {
	t.Helper()
	timer := time.NewTimer(2 * time.Second)
	defer timer.Stop()
	for {
		select {
		case event := <-events:
			if event.Snapshot.Session != after.Session || event.Snapshot.Sequence <= after.Sequence {
				continue
			}
			if enabled && len(event.Spectrum) == mpvSpectrumBands && slices.Max(event.Spectrum) > 0 {
				if event.SpectrumSampleRate <= 0 {
					t.Fatalf("频谱缺少 PCM 采样率: %d", event.SpectrumSampleRate)
				}
				return
			}
			if !enabled {
				if len(event.Spectrum) != 0 || event.SpectrumSampleRate != 0 {
					t.Fatal("关闭频谱后仍发送数据")
				}
				return
			}
		case <-timer.C:
			t.Fatalf("AC-4 频谱超时 (enabled=%t)", enabled)
		}
	}
}
