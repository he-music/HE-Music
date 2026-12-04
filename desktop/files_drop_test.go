package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestCollectDroppedAudio(t *testing.T) {
	dir := t.TempDir()
	nested := filepath.Join(dir, "nested")
	requireTestNoError(t, os.Mkdir(nested, 0o700))
	for _, name := range []string{"a.mp3", "b.MP3", "cover.png", "nested/hidden.mp3"} {
		requireTestNoError(t, os.WriteFile(filepath.Join(dir, name), downloadMP3(), 0o600))
	}
	a, b := filepath.Join(dir, "a.mp3"), filepath.Join(dir, "b.MP3")
	if err := os.Symlink(a, filepath.Join(dir, "link.mp3")); err != nil {
		t.Logf("无法创建测试软链接: %v", err)
	}
	tracks, paths := collectDroppedAudio(t.Context(), audioDropBatch{
		paths: []string{dir, a, b, "relative.mp3"}, readDirectories: true,
	})
	if !slices.Equal(paths, []string{a, b}) || len(tracks) != 2 {
		t.Fatalf("仅应接收文件夹中的直接音频子项，并去重: %v", paths)
	}
	if tracks[1].ID != droppedAudioID(b) || tracks[1].Filename != "b.MP3" || tracks[1].Metadata.Codec != "mp3" {
		t.Fatalf("文件与原始编码不匹配: %+v", tracks[1])
	}
	_, selected := collectDroppedAudio(t.Context(), audioDropBatch{paths: []string{dir, b}})
	if !slices.Equal(selected, []string{b}) {
		t.Fatalf("文件选择器不得枚举目录: %v", selected)
	}
}

func TestDroppedAudioRestoresGatewayAndMpvPlayback(t *testing.T) {
	settingsDir := t.TempDir()
	dir := t.TempDir()
	path := filepath.Join(dir, "从曲库以外拖入的歌曲.mp3")
	requireTestNoError(t, os.WriteFile(path, []byte("0123456789"), 0o600))
	requireTestNoError(t, os.WriteFile(filepath.Join(dir, "从曲库以外拖入的歌曲.lrc"), []byte("[00:01.00]drop"), 0o600))
	store := new(audioDropStore)
	requireTestNoError(t, store.load(settingsDir))
	requireTestNoError(t, store.remember([]string{path}))
	requireTestNoError(t, droppedAudioPaths.load(settingsDir))
	t.Cleanup(func() {
		droppedAudioPaths.mu.Lock()
		defer droppedAudioPaths.mu.Unlock()
		droppedAudioPaths.replace(nil)
		droppedAudioPaths.file = ""
	})
	id := droppedAudioID(path)
	_, base := gatewayTestServer(t, GatewayAPIConfig{})
	resourceURL := base + "/__local/audio?drop=" + id
	response, body := gatewayRequest(t, "HEAD", resourceURL, "", nil)
	if response.StatusCode != http.StatusOK || body != "" || response.Header.Get("Content-Length") != "10" {
		t.Fatalf("HEAD: %d %v %q", response.StatusCode, response.Header, body)
	}
	response, body = gatewayRequest(t, "GET", resourceURL, "", map[string]string{"Range": "bytes=2-4"})
	if response.StatusCode != http.StatusPartialContent || body != "234" {
		t.Fatalf("读取音频范围: %d %q", response.StatusCode, body)
	}
	response, body = gatewayRequest(t, "GET", base+"/__local/lyrics?drop="+id+"&source=sidecar", "", nil)
	if response.StatusCode != http.StatusOK || body != "[00:01.00]drop" {
		t.Fatalf("读取旁挂歌词: %d %q", response.StatusCode, body)
	}
	gateway := &NetworkGateway{host: "127.0.0.1:34567", prefix: "/secret"}
	registry := &mpvResourceRegistry{entries: make(map[string]*mpvResource)}
	url := "http://" + gateway.host + gateway.prefix + "/__local/audio?drop=" + id
	resource, err := registry.create(t.Context(), t.Context(), nil, gateway, MpvLoadRequest{URL: url})
	requireTestNoError(t, err)
	defer resource.close()
	req := httptest.NewRequest("GET", resource.url, nil)
	req.Header.Set("Range", "bytes=2-4")
	recorder := httptest.NewRecorder()
	registry.serve(gateway, recorder, req, resource.token)
	if recorder.Code != http.StatusPartialContent || recorder.Body.String() != "234" {
		t.Fatalf("MPV 读取范围: %d %q", recorder.Code, recorder.Body.String())
	}
	resource.close()
	for _, invalid := range []string{url + "&path=/tmp/song.mp3", url + "#fragment"} {
		if resource, err := registry.create(t.Context(), t.Context(), nil, gateway, MpvLoadRequest{URL: invalid}); err == nil {
			resource.close()
			t.Fatalf("MPV 不应接受非精确拖入 URL: %q", invalid)
		}
	}
	requireTestNoError(t, os.Remove(path))
	response, _ = gatewayRequest(t, "HEAD", resourceURL, "", nil)
	if response.StatusCode != http.StatusNotFound {
		t.Fatalf("文件已移动: %d", response.StatusCode)
	}
}
