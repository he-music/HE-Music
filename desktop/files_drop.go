package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/v2"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/egoist/mygo"

	"github.com/he-music/HE-Music/desktop/metadata"
)

const (
	droppedAudioFile = "dropped-audio-paths.json"
	dropDSFExtension = ".dsf"
	maxDropPaths     = 512
	maxDropFiles     = 256
	maxDropRecords   = 4096
	maxDropEntries   = 4096
	maxDropBatches   = 8
)

var (
	errAudioDrop      = errors.New("file drop is unavailable")
	desktopAudioDrop  = mygo.NewEvent[uint64]("desktop:audio-drop")
	droppedAudioPaths = audioDropStore{}
)

type DroppedAudio struct {
	ID       string        `json:"id"`
	Filename string        `json:"filename"`
	Size     int64         `json:"size"`
	Metadata metadata.Info `json:"metadata"`
}

type audioDropBatch struct {
	paths           []string
	readDirectories bool
}

type audioDropStore struct {
	mu    sync.RWMutex
	file  string
	paths map[string]string
	order []string
}

// 只有原生拖放能添加精确到文件的只读记录。恢复队列只需要 ID，不授予任何目录权限。
func (store *audioDropStore) load(dir string) error {
	store.mu.Lock()
	defer store.mu.Unlock()
	store.file = filepath.Join(dir, droppedAudioFile)
	file, _, err := openDropRegular(store.file)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, settingsMaxBytes+1))
	var paths []string
	if err != nil || len(data) > settingsMaxBytes || json.Unmarshal(data, &paths) != nil || len(paths) > maxDropRecords {
		return errAudioDrop
	}
	for _, path := range paths {
		if !validDropPath(path) || !isDropAudioName(path) {
			return errAudioDrop
		}
	}
	store.replace(paths)
	return nil
}

func (store *audioDropStore) replace(paths []string) {
	store.order = paths
	store.paths = make(map[string]string, len(paths))
	for _, path := range paths {
		store.paths[droppedAudioID(path)] = path
	}
}

func (store *audioDropStore) remember(paths []string) error {
	store.mu.Lock()
	defer store.mu.Unlock()
	seen := make(map[string]bool, len(paths))
	for _, path := range paths {
		seen[path] = true
	}
	next := make([]string, 0, len(store.order)+len(paths))
	for _, path := range store.order {
		if !seen[path] {
			next = append(next, path)
		}
	}
	next = append(next, paths...)
	if len(next) > maxDropRecords {
		next = next[len(next)-maxDropRecords:]
	}
	if store.file == "" {
		store.replace(next)
		return nil
	}
	data, err := json.Marshal(next)
	// 超长路径很多时淘汰最旧的记录，保证下次启动仍能读取整个文件。
	for err == nil && len(data) > settingsMaxBytes && len(next) > 1 {
		next = next[min(len(paths), len(next)-1):]
		data, err = json.Marshal(next)
	}
	if err != nil || len(data) > settingsMaxBytes {
		return errAudioDrop
	}
	store.replace(next)
	save, err := prepareSettingsSave(store.file, data)
	if err != nil {
		return err
	}
	defer save.cleanup()
	return save.replace()
}

func (store *audioDropStore) open(id string) (*os.File, os.FileInfo, string, error) {
	store.mu.RLock()
	path := store.paths[id]
	store.mu.RUnlock()
	if path == "" {
		return nil, nil, "", os.ErrNotExist
	}
	file, info, err := openDropRegular(path)
	return file, info, path, err
}

func droppedAudioID(path string) string {
	hash := sha256.Sum256([]byte(path))
	return hex.EncodeToString(hash[:])
}

func validDropPath(path string) bool {
	return filepath.IsAbs(path) && len(path) <= 4096 && filepath.Clean(path) == path && !strings.ContainsRune(path, 0)
}

func isDropAudioName(path string) bool {
	return supportedLocalAudioName(path) || strings.EqualFold(filepath.Ext(path), dropDSFExtension)
}

// 先过滤特殊文件，再以非阻塞方式打开，核对没有在两步之间换成其他文件。
func openDropRegular(path string) (*os.File, os.FileInfo, error) {
	before, err := os.Lstat(path)
	if err != nil {
		return nil, nil, err
	}
	if !before.Mode().IsRegular() {
		return nil, nil, errFilesPath
	}
	file, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, nil, err
	}
	after, err := file.Stat()
	if err != nil || !after.Mode().IsRegular() || !os.SameFile(before, after) {
		file.Close()
		return nil, nil, errFilesChanged
	}
	return file, after, nil
}

func readDropDirectory(path string, stat os.FileInfo, limit int) []os.DirEntry {
	dir, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil
	}
	defer dir.Close()
	opened, err := dir.Stat()
	if err != nil || !os.SameFile(stat, opened) {
		return nil
	}
	entries, _ := dir.ReadDir(limit)
	slices.SortFunc(entries, func(a, b os.DirEntry) int { return strings.Compare(a.Name(), b.Name()) })
	return entries
}

func readDroppedAudio(ctx context.Context, path string) (DroppedAudio, error) {
	file, stat, err := openDropRegular(path)
	if err != nil {
		return DroppedAudio{}, err
	}
	defer file.Close()
	info, err := metadata.ParseScan(&displayReader{ctx: ctx, source: file, remaining: 16 << 20}, stat.Size())
	if err != nil {
		info = metadata.Info{}
	}
	name := stat.Name()
	if info.Title == "" {
		info.Title = strings.TrimSuffix(name, filepath.Ext(name))
	}
	return DroppedAudio{ID: droppedAudioID(path), Filename: name, Size: stat.Size(), Metadata: boundedScanInfo(info)}, nil
}

func collectDroppedAudio(ctx context.Context, batch audioDropBatch) ([]DroppedAudio, []string) {
	tracks, accepted := []DroppedAudio{}, []string{}
	seen := make(map[string]bool)
	entriesLeft := maxDropEntries
	add := func(path string) {
		if len(tracks) == maxDropFiles || ctx.Err() != nil || !validDropPath(path) || seen[path] || !isDropAudioName(path) {
			return
		}
		seen[path] = true
		if track, err := readDroppedAudio(ctx, path); err == nil {
			tracks = append(tracks, track)
			accepted = append(accepted, path)
		}
	}
	for _, path := range batch.paths {
		if ctx.Err() != nil || len(tracks) == maxDropFiles {
			break
		}
		path = filepath.Clean(path)
		if !validDropPath(path) {
			continue
		}
		stat, err := os.Lstat(path)
		if err != nil || !stat.IsDir() {
			add(path)
			continue
		}
		if !batch.readDirectories || entriesLeft == 0 {
			continue
		}
		// 只枚举直接子项，限制一次拖放的枚举量。
		entries := readDropDirectory(path, stat, entriesLeft)
		entriesLeft -= len(entries)
		for _, entry := range entries {
			if len(tracks) == maxDropFiles || ctx.Err() != nil {
				break
			}
			if entry.Type().IsRegular() {
				add(filepath.Join(path, entry.Name()))
			}
		}
	}
	return tracks, accepted
}

func (l *DesktopLifecycle) onAudioDrop(event *mygo.FileDropEvent) {
	_ = l.queueAudioPaths(event.Paths, true)
}

func (l *DesktopLifecycle) queueAudioPaths(paths []string, readDirectories bool) error {
	if len(paths) == 0 {
		return nil
	}
	if !l.state.ready() || len(l.audioDrops) >= maxDropBatches {
		return errAudioDrop
	}
	if l.audioDrops == nil {
		l.audioDrops = make(map[uint64]audioDropBatch)
	}
	l.nextAudioDrop++
	id := l.nextAudioDrop
	l.audioDrops[id] = audioDropBatch{slices.Clone(paths[:min(len(paths), maxDropPaths)]), readDirectories}
	if err := desktopAudioDrop.EmitPage(l.main.Page(), id); err != nil {
		delete(l.audioDrops, id)
		return errAudioDrop
	}
	return nil
}

// TakeAudioDrop accepts a one-time batch identifier, never paths from the page.
func (l *DesktopLifecycle) TakeAudioDrop(ctx context.Context, id uint64) ([]DroppedAudio, error) {
	var batch audioDropBatch
	if err := l.call(ctx, true, func() error {
		batch = l.audioDrops[id]
		delete(l.audioDrops, id)
		if len(batch.paths) == 0 {
			return errAudioDrop
		}
		return nil
	}); err != nil {
		return nil, err
	}
	scan, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	tracks, accepted := collectDroppedAudio(scan, batch)
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if len(accepted) > 0 {
		if err := droppedAudioPaths.remember(accepted); err != nil {
			return tracks, nil // 当前会话仍能播放已登记的曲目。
		}
	}
	return tracks, nil
}
