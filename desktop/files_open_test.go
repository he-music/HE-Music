package main

import (
	"context"
	"slices"
	"testing"
)

func TestAudioOpenDialogFilters(t *testing.T) {
	opts := audioOpenDialogOptions(nil, "en")
	if opts.Directory || !opts.Multiple || opts.Title != "Open Audio Files" || len(opts.Filters) != 1 {
		t.Fatalf("需要仅限音频文件的多选窗口: %+v", opts)
	}
	extensions := opts.Filters[0].Extensions
	if !slices.Contains(extensions, "dsf") || len(extensions) != len(localAudioExtensions)+1 {
		t.Fatalf("文件选择器未涵盖全部拖入格式: %v", extensions)
	}
	for _, ext := range extensions {
		if !isDropAudioName("audio." + ext) {
			t.Fatalf("文件选择器包含不支持的格式: %s", ext)
		}
	}
}

func TestAudioOpenDialogDoesNotOutliveOwner(t *testing.T) {
	owner, cancel := context.WithCancel(t.Context())
	defer cancel()
	l := DesktopLifecycle{state: lifecycleState{owner: owner}}
	epoch, err := l.traySession.begin()
	requireTestNoError(t, err)
	picker := &audioFileDialog{owner: owner, epoch: epoch}
	if !l.ownsAudioFileDialog(picker) {
		t.Fatal("当前页面应当能够接收选择结果")
	}
	_, err = l.traySession.begin()
	requireTestNoError(t, err)
	if l.ownsAudioFileDialog(picker) {
		t.Fatal("同一页面的旧会话也不再接收选择结果")
	}
	picker.epoch = l.traySession.state.Epoch
	cancel()
	if l.ownsAudioFileDialog(picker) {
		t.Fatal("已注销页面不应接收选择结果")
	}
}
