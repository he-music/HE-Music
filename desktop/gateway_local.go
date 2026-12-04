package main

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/he-music/HE-Music/desktop/metadata"
)

// Local library resources use the existing path route; dropped tracks use their approved ID.
func serveLocalResource(w http.ResponseWriter, r *http.Request, kind string) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	query := r.URL.Query()
	dropped := query.Has("drop")
	name := query.Get("path")
	var source *os.File
	var stat os.FileInfo
	var err error
	if dropped {
		if query.Has("path") || len(query["drop"]) != 1 {
			http.NotFound(w, r)
			return
		}
		source, stat, name, err = droppedAudioPaths.open(query.Get("drop"))
	} else {
		if !filepath.IsAbs(name) {
			http.Error(w, "absolute path required", http.StatusBadRequest)
			return
		}
		source, stat, err = openLibraryLocalResource(name)
	}
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer source.Close()
	if kind == "audio" {
		mime := localAudioExtensions[strings.ToLower(filepath.Ext(name))]
		if mime == "" {
			mime = "application/octet-stream"
		}
		w.Header().Set("Content-Type", mime)
		w.Header().Set("Cache-Control", "no-store")
		http.ServeContent(w, r, stat.Name(), stat.ModTime(), source)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	base := strings.TrimSuffix(name, filepath.Ext(name))
	var data []byte
	mime := "text/plain; charset=utf-8"
	switch kind {
	case "artwork":
		data, mime = localResourceArtwork(ctx, source, stat.Size(), base, dropped)
	case "lyrics":
		switch query.Get("source") {
		case "embedded":
			data = localResourceEmbeddedLyrics(ctx, source, stat.Size())
		case "sidecar":
			data = localResourceSidecarLyrics(ctx, base, dropped)
		case "":
			data = localResourceSidecarLyrics(ctx, base, dropped)
			if len(data) == 0 {
				data = localResourceEmbeddedLyrics(ctx, source, stat.Size())
			}
		default:
			http.Error(w, "invalid lyrics source", http.StatusBadRequest)
			return
		}
	default:
		http.NotFound(w, r)
		return
	}
	if len(data) == 0 || ctx.Err() != nil {
		http.NotFound(w, r)
		return
	}
	if dropped {
		w.Header().Set("Cache-Control", "no-store")
	} else {
		w.Header().Set("Cache-Control", "private, max-age=3600")
	}
	w.Header().Set("Content-Type", mime)
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(data))
}

const (
	localResourceImageLimit  = 8 << 20
	localResourceLyricsLimit = 1 << 20
)

func openLibraryLocalResource(name string) (*os.File, os.FileInfo, error) {
	file, err := os.Open(name)
	if err != nil {
		return nil, nil, err
	}
	stat, err := file.Stat()
	if err != nil || !stat.Mode().IsRegular() {
		file.Close()
		return nil, nil, errFilesPath
	}
	return file, stat, nil
}

func localResourceArtwork(ctx context.Context, source io.ReaderAt, size int64, base string, dropped bool) ([]byte, string) {
	parsed, _ := metadata.Parse(&displayReader{ctx: ctx, source: source, remaining: 16 << 20}, size)
	for _, front := range []bool{true, false} {
		for _, picture := range parsed.Pictures {
			if (picture.Type == 3) != front {
				continue
			}
			if mime := localResourceImageMIME(picture.Data); mime != "" {
				return picture.Data, mime
			}
		}
	}
	for _, ext := range []string{".jpg", ".jpeg", ".png", ".webp", ".gif", ".JPG", ".JPEG", ".PNG", ".WEBP", ".GIF"} {
		data := readLocalResourceSidecar(ctx, base+ext, localResourceImageLimit, dropped)
		if mime := localResourceImageMIME(data); mime != "" {
			return data, mime
		}
	}
	return nil, ""
}

func localResourceImageMIME(data []byte) string {
	if len(data) == 0 || len(data) > localResourceImageLimit {
		return ""
	}
	switch mime := http.DetectContentType(data); mime {
	case "image/jpeg", "image/png", "image/gif", "image/webp":
		return mime
	default:
		return ""
	}
}

func localResourceSidecarLyrics(ctx context.Context, base string, dropped bool) []byte {
	data := readLocalResourceSidecar(ctx, base+".lrc", localResourceLyricsLimit, dropped)
	if !utf8.Valid(data) {
		return nil
	}
	return bytes.TrimPrefix(data, []byte{0xef, 0xbb, 0xbf})
}

func localResourceEmbeddedLyrics(ctx context.Context, source io.ReaderAt, size int64) []byte {
	parsed, err := metadata.ParseScan(&displayReader{ctx: ctx, source: source, remaining: 16 << 20}, size)
	if err != nil || len(parsed.Lyrics) > localResourceLyricsLimit || !utf8.ValidString(parsed.Lyrics) {
		return nil
	}
	return []byte(parsed.Lyrics)
}

func readLocalResourceSidecar(ctx context.Context, name string, limit int64, dropped bool) []byte {
	if ctx.Err() != nil {
		return nil
	}
	var file *os.File
	var stat os.FileInfo
	var err error
	if dropped {
		file, stat, err = openDropRegular(name)
	} else {
		file, stat, err = openLibraryLocalResource(name)
	}
	if err != nil {
		return nil
	}
	defer file.Close()
	if stat.Size() > limit {
		return nil
	}
	data, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil || int64(len(data)) > limit || ctx.Err() != nil {
		return nil
	}
	return data
}

type displayReader struct {
	ctx       context.Context
	source    io.ReaderAt
	mu        sync.Mutex
	remaining int64
}

func (r *displayReader) ReadAt(p []byte, off int64) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	r.mu.Lock()
	if int64(len(p)) > r.remaining {
		r.mu.Unlock()
		return 0, errMetadataLimit
	}
	r.remaining -= int64(len(p))
	r.mu.Unlock()
	return r.source.ReadAt(p, off)
}
