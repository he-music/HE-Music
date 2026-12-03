package transform

import (
	"bufio"
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"testing/iotest"
	"testing/synctest"
	"time"
)

// buildSampleMP4 构造一个多样本 faststart（ftyp+moov+mdat）CENC AES-CTR 的合成 MP4。
// 每个样本用各自的 IV 整块加密；stsd 的 sample entry 为 enca（含 frma=mp4a 与 tenc）。
func buildSampleMP4(t testing.TB, key []byte, sampleSizes []int, ordered bool) (file, plain []byte, p Parameters) {
	t.Helper()
	block, err := aes.NewCipher(key)
	if err != nil {
		t.Fatal(err)
	}
	plain = make([]byte, 0)
	for i, size := range sampleSizes {
		sample := make([]byte, size)
		for j := range sample {
			sample[j] = byte(i*31 + j*7)
		}
		plain = append(plain, sample...)
	}

	// stsz
	stsz := make([]byte, 12+4*len(sampleSizes))
	binary.BigEndian.PutUint32(stsz[8:12], uint32(len(sampleSizes)))
	for i, size := range sampleSizes {
		binary.BigEndian.PutUint32(stsz[12+4*i:], uint32(size))
	}

	// senc：flags=0 无 subsample，每样本 8 字节 IV
	senc := make([]byte, 8+8*len(sampleSizes))
	binary.BigEndian.PutUint32(senc[4:8], uint32(len(sampleSizes)))
	encrypted := make([]byte, 0)
	pos := 0
	for i, size := range sampleSizes {
		iv := []byte{byte(i + 1), 2, 3, 4, 5, 6, 7, 8}
		copy(senc[8+8*i:], iv)
		fullIV := make([]byte, aes.BlockSize)
		copy(fullIV, iv)
		out := make([]byte, size)
		cipher.NewCTR(block, fullIV).XORKeyStream(out, plain[pos:pos+size])
		encrypted = append(encrypted, out...)
		pos += size
	}

	tenc := make([]byte, 8)
	tenc[7] = 8
	sinf := mp4TestBox("sinf", mp4TestBox("frma", []byte("mp4a")), mp4TestBox("schi", mp4TestBox("tenc", tenc)))
	stsd := mp4TestBox("stsd", make([]byte, 8), mp4TestBox("enca", make([]byte, 28), sinf))
	stbl := mp4TestBox("stbl", stsd, mp4TestBox("stsz", stsz), mp4TestBox("senc", senc))
	moov := mp4TestBox("moov", mp4TestBox("trak", mp4TestBox("mdia", mp4TestBox("minf", stbl))))
	ftyp := mp4TestBox("ftyp", []byte("M4A "))
	mdat := mp4TestBox("mdat", encrypted)
	if ordered {
		file = bytes.Join([][]byte{ftyp, moov, mdat}, nil)
	} else {
		file = bytes.Join([][]byte{ftyp, mdat, moov}, nil)
	}
	p = Parameters{Version: Version, Kind: SampleCTR, Key: key}
	return file, plain, p
}

func TestSampleStreamMatchesWholeDecrypt(t *testing.T) {
	key := []byte("0123456789abcdef")
	file, plain, p := buildSampleMP4(t, key, []int{185, 0, 186, 290, 279, 64}, true)
	file = append(file, mp4TestBox("free", []byte("trailing box"))...)
	expected, err := DecryptSamples(file, p, false)
	if err != nil {
		t.Fatalf("whole decrypt: %v", err)
	}

	for _, tc := range []struct {
		name string
		src  io.Reader
	}{
		{"buffer", bytes.NewReader(file)},
		{"onebyte", iotest.OneByteReader(bytes.NewReader(file))},
	} {
		t.Run(tc.name, func(t *testing.T) {
			src := bufio.NewReader(tc.src)
			header, mediaBytes, err := readSampleHeader(src)
			if err != nil {
				t.Fatalf("readSampleHeader: %v", err)
			}
			dec, err := newSampleDecryptor(header, src, mediaBytes, int64(len(file)), key)
			if err != nil {
				t.Fatalf("newSampleDecryptor: %v", err)
			}
			got, err := io.ReadAll(dec)
			if err != nil {
				t.Fatalf("read all: %v", err)
			}
			if !bytes.Equal(got, expected) {
				t.Fatalf("stream output != whole decrypt (got %d bytes, want %d)", len(got), len(expected))
			}
			if !bytes.Contains(got, plain[len(plain)-4:]) {
				t.Fatalf("missing decrypted tail")
			}
		})
	}
}

func TestSampleStreamRejectsNonFaststart(t *testing.T) {
	key := []byte("0123456789abcdef")
	file, _, _ := buildSampleMP4(t, key, []int{100, 120}, false)
	if _, _, err := readSampleHeader(bufio.NewReader(bytes.NewReader(file))); !errors.Is(err, errNotFaststart) {
		t.Fatal("expected non-faststart (moov after mdat) to be rejected")
	}
}

func TestSampleStreamRejectsTruncatedSample(t *testing.T) {
	file, _, p := buildSampleMP4(t, []byte("0123456789abcdef"), []int{200, 300}, true)
	src := bufio.NewReader(bytes.NewReader(file[:len(file)-1]))
	prefix, mediaBytes, err := readSampleHeader(src)
	if err != nil {
		t.Fatal(err)
	}
	dec, err := newSampleDecryptor(prefix, src, mediaBytes, -1, p.Key)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := io.Copy(io.Discard, dec); !errors.Is(err, io.ErrUnexpectedEOF) {
		t.Fatalf("truncated sample: got %v, want unexpected EOF", err)
	}
}

func TestParseSingleRange(t *testing.T) {
	cases := []struct {
		header   string
		total    int64
		start    int64
		end      int64
		hasRange bool
	}{
		{"", 100, 0, 0, false},
		{"bytes=0-", 100, 0, 99, true},
		{"bytes=10-19", 100, 10, 19, true},
		{"bytes=90-", 100, 90, 99, true},
		{"bytes=-10", 100, 90, 99, true},
		{"bytes=10-19", -1, 0, 0, false},
		{"bytes=0-1,3-4", 100, 0, 0, false},
	}
	for _, c := range cases {
		s, e, ok := parseSingleRange(c.header, c.total)
		if ok != c.hasRange || (ok && (s != c.start || e != c.end)) {
			t.Fatalf("parseSingleRange(%q,%d)=(%d,%d,%v), want (%d,%d,%v)", c.header, c.total, s, e, ok, c.start, c.end, c.hasRange)
		}
	}
}

func newTestServer(t *testing.T, file []byte) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "video/mp4")
		w.Header().Set("Content-Length", strconv.Itoa(len(file)))
		w.Header().Set("Accept-Ranges", "bytes")
		if r.Method == http.MethodHead {
			w.WriteHeader(http.StatusOK)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(file)
	}))
}

func TestServeSampleAudioStreamsCachesAndRange(t *testing.T) {
	key := []byte("0123456789abcdef")
	file, _, p := buildSampleMP4(t, key, []int{120, 200, 260, 190}, true)
	expected, err := DecryptSamples(file, p, false)
	if err != nil {
		t.Fatal(err)
	}
	srv := newTestServer(t, file)
	defer srv.Close()
	target := srv.URL + "/audio.m4a"

	server, err := NewAudioServer(srv.Client(), AudioOptions{MaxRequests: 1, CacheBytes: 1 << 20, CacheTTL: time.Minute})
	if err != nil {
		t.Fatal(err)
	}
	params, err := Encode(p)
	if err != nil {
		t.Fatal(err)
	}

	// 首次整段请求：流式解密并写入缓存。
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "http://audio.local/", nil)
	server.ServeAudio(rec, req, target, params)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if got := rec.Body.Bytes(); !bytes.Equal(got, expected) {
		t.Fatalf("streamed body mismatch: got %d, want %d", len(got), len(expected))
	}
	cacheKey := sha256Key(target, params)
	if server.cached(cacheKey) == nil {
		t.Fatal("expected plaintext written to cache after full stream")
	}

	// 命中缓存后的 Range 请求。
	rec2 := httptest.NewRecorder()
	req2 := httptest.NewRequest(http.MethodGet, "http://audio.local/", nil)
	req2.Header.Set("Range", "bytes=10-29")
	server.ServeAudio(rec2, req2, target, params)
	if rec2.Code != http.StatusPartialContent {
		t.Fatalf("range status = %d, want 206", rec2.Code)
	}
	if got := rec2.Body.Bytes(); !bytes.Equal(got, expected[10:30]) {
		t.Fatalf("range body mismatch: got %v, want %v", got, expected[10:30])
	}
	if cr := rec2.Header().Get("Content-Range"); !strings.Contains(cr, "10-29/"+strconv.Itoa(len(expected))) {
		t.Fatalf("content-range = %q", cr)
	}
}

func TestServeSampleAudioShortRangeDoesNotFillCache(t *testing.T) {
	key := []byte("0123456789abcdef")
	file, _, p := buildSampleMP4(t, key, []int{120, 200, 260, 64 << 10}, true)
	expected, err := DecryptSamples(file, p, false)
	if err != nil {
		t.Fatal(err)
	}
	src := bytes.NewReader(file)
	client := &http.Client{Transport: flightRoundTripFunc(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: http.StatusOK, ContentLength: int64(len(file)), Body: io.NopCloser(src)}, nil
	})}
	server, err := NewAudioServer(client, AudioOptions{MaxRequests: 1, CacheBytes: 1 << 20, CacheTTL: time.Minute})
	if err != nil {
		t.Fatal(err)
	}
	target := "https://audio.example/test"
	params, err := Encode(p)
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "http://audio.local/", nil)
	req.Header.Set("Range", "bytes=250-319")
	server.ServeAudio(rec, req, target, params)
	if rec.Code != http.StatusPartialContent {
		t.Fatalf("status = %d, want 206", rec.Code)
	}
	if got := rec.Body.Bytes(); !bytes.Equal(got, expected[250:320]) {
		t.Fatalf("range body mismatch: got %d bytes", len(got))
	}
	if src.Len() < 60<<10 || server.cached(sha256Key(target, params)) != nil {
		t.Fatalf("short Range read %d upstream bytes or populated the cache", len(file)-src.Len())
	}
}

func TestServeSampleAudioStartsBeforeMdatArrives(t *testing.T) {
	sizes := make([]int, 512)
	for i := range sizes {
		sizes[i] = 64
	}
	file, _, p := buildSampleMP4(t, []byte("0123456789abcdef"), sizes, true)
	mdat, err := findBox(file, "mdat", 0, len(file))
	if err != nil {
		t.Fatal(err)
	}
	end := mdat.offset + mdat.headerSize
	ready := make(chan struct{}, 1)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Length", strconv.Itoa(len(file)))
		_, _ = w.Write(file[:end])
		if err := http.NewResponseController(w).Flush(); err != nil {
			return
		}
		select {
		case <-ready:
			_, _ = w.Write(file[end:])
		case <-r.Context().Done():
		}
	}))
	defer upstream.Close()
	params := encodeSampleTestParams(t, p)
	downstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ServeAudio(w, r, upstream.Client(), upstream.URL, params)
	}))
	defer func() { close(ready); downstream.Close() }()
	client := downstream.Client()
	client.Timeout = 5 * time.Second
	resp, err := client.Get(downstream.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d, want 200", resp.StatusCode)
	}
	first := make([]byte, 1024)
	if _, err := io.ReadFull(resp.Body, first); err != nil {
		t.Fatalf("did not receive first bytes before mdat was sent: %v", err)
	}
	ready <- struct{}{}
	if n, err := io.Copy(io.Discard, resp.Body); err != nil || n+int64(len(first)) != int64(len(file)) {
		t.Fatalf("audio stream ended after %d bytes: %v", int64(len(first))+n, err)
	}
}

func sha256Key(rawURL, params string) [32]byte {
	return sha256.Sum256([]byte(rawURL + "\x00" + params))
}

func TestSampleRequestsHonorMaxRequests(t *testing.T) {
	file, _, p := buildSampleMP4(t, []byte("0123456789abcdef"), []int{200, 300}, true)
	params := encodeSampleTestParams(t, p)
	synctest.Test(t, func(t *testing.T) {
		entered, release, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
		client := &http.Client{Transport: flightRoundTripFunc(func(r *http.Request) (*http.Response, error) {
			if r.Method == http.MethodGet {
				close(entered)
				<-release
			}
			return &http.Response{StatusCode: http.StatusOK, ContentLength: int64(len(file)), Body: io.NopCloser(bytes.NewReader(file))}, nil
		})}
		server, err := NewAudioServer(client, AudioOptions{MaxRequests: 1})
		if err != nil {
			t.Fatal(err)
		}
		query := "/?" + url.Values{"url": {"https://audio.example/test"}, "audio_params": {params}}.Encode()
		perform := func(method string) *httptest.ResponseRecorder {
			rec := httptest.NewRecorder()
			req := httptest.NewRequestWithContext(t.Context(), method, query, nil)
			ServeAudioRequest(rec, req, client, server, nil)
			return rec
		}
		go func() {
			defer close(done)
			perform(http.MethodGet)
		}()
		<-entered
		busy := perform(http.MethodHead)
		close(release)
		<-done
		if busy.Code != http.StatusServiceUnavailable || busy.Header().Get("Retry-After") != "1" {
			t.Fatalf("busy response = %d, want 503 with Retry-After", busy.Code)
		}
		if head := perform(http.MethodHead); head.Code != http.StatusOK {
			t.Fatalf("request slot was not released: HEAD = %d", head.Code)
		}
	})
}

func TestServeSampleAudioIfRangeBeforeAndAfterCache(t *testing.T) {
	file, _, p := buildSampleMP4(t, []byte("0123456789abcdef"), []int{200, 300}, true)
	expected, err := DecryptSamples(file, p, false)
	if err != nil {
		t.Fatal(err)
	}
	params := encodeSampleTestParams(t, p)
	upstream := newTestServer(t, file)
	defer upstream.Close()
	server, err := NewAudioServer(upstream.Client(), AudioOptions{MaxRequests: 1, CacheBytes: int64(len(file)), CacheTTL: time.Minute})
	if err != nil {
		t.Fatal(err)
	}
	for _, stage := range []string{"cold", "warm"} {
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		req.Header.Set("Range", "bytes=10-19")
		req.Header.Set("If-Range", `"older-representation"`)
		rec := httptest.NewRecorder()
		server.ServeAudio(rec, req, upstream.URL, params)
		if rec.Code != http.StatusOK || !bytes.Equal(rec.Body.Bytes(), expected) {
			t.Fatalf("%s cache: status=%d bytes=%d, want full 200 response", stage, rec.Code, rec.Body.Len())
		}
		if server.cached(sha256Key(upstream.URL, params)) == nil {
			t.Fatalf("%s cache: expected a complete cache entry", stage)
		}
	}
}

func TestServeSampleAudioValidatesMediaBounds(t *testing.T) {
	for _, tt := range []struct {
		name      string
		faststart bool
		badTable  bool
		status    int
	}{
		{"fallback", false, false, http.StatusOK},
		{"short sample table", true, true, http.StatusBadGateway},
	} {
		t.Run(tt.name, func(t *testing.T) {
			file, _, p := buildSampleMP4(t, []byte("0123456789abcdef"), []int{200, 300}, tt.faststart)
			expected, err := DecryptSamples(file, p, false)
			if err != nil {
				t.Fatal(err)
			}
			if tt.badTable {
				stsz := bytes.Index(file, []byte("stsz")) + 4
				binary.BigEndian.PutUint32(file[stsz+12:], 199)
			}
			upstream := newTestServer(t, file)
			defer upstream.Close()
			rec := httptest.NewRecorder()
			ServeAudio(rec, httptest.NewRequest(http.MethodGet, "/", nil), upstream.Client(), upstream.URL, encodeSampleTestParams(t, p))
			if rec.Code != tt.status || (tt.status == http.StatusOK && !bytes.Equal(rec.Body.Bytes(), expected)) {
				t.Fatalf("status=%d, want %d; bytes=%d", rec.Code, tt.status, rec.Body.Len())
			}
		})
	}
}

func TestBoundedAudioReader(t *testing.T) {
	for _, tt := range []struct {
		input   string
		wantErr error
	}{
		{"abc", nil},
		{"abcd", errAudioTooLarge},
	} {
		src := &boundedAudioReader{src: strings.NewReader(tt.input), remaining: 3}
		got, err := io.ReadAll(src)
		if string(got) != "abc" || !errors.Is(err, tt.wantErr) {
			t.Fatalf("input %q: got %q and %v; want abc and %v", tt.input, got, err, tt.wantErr)
		}
	}
}

func encodeSampleTestParams(t *testing.T, p Parameters) string {
	t.Helper()
	auth, err := Encode(p)
	if err != nil {
		t.Fatal(err)
	}
	return auth
}

func BenchmarkSampleStream(b *testing.B) {
	sizes := make([]int, 8192)
	for i := range sizes {
		sizes[i] = 512
	}
	file, _, p := buildSampleMP4(b, []byte("0123456789abcdef"), sizes, true)
	b.SetBytes(int64(len(file)))
	b.ReportAllocs()
	for b.Loop() {
		src := bufio.NewReader(bytes.NewReader(file))
		prefix, mediaBytes, err := readSampleHeader(src)
		if err != nil {
			b.Fatal(err)
		}
		dec, err := newSampleDecryptor(prefix, src, mediaBytes, int64(len(file)), p.Key)
		if err != nil {
			b.Fatal(err)
		}
		if n, err := io.Copy(io.Discard, dec); err != nil || n != int64(len(file)) {
			b.Fatalf("copy n=%d err=%v", n, err)
		}
	}
}
