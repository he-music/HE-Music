package main

import (
	"context"
	"maps"
	"runtime"
	"slices"
	"strings"

	"github.com/egoist/mygo"
)

type audioFileDialog struct {
	owner context.Context
	epoch uint64
	opts  mygo.OpenDialogOptions
}

func audioOpenLabels(language string) (title, filter, failure string) {
	if language == "en" {
		return "Open Audio Files", "Audio Files", "Could not open audio files"
	}
	return "打开音频文件", "音频文件", "无法打开音频文件"
}

func audioOpenDialogOptions(win *mygo.Window, language string) mygo.OpenDialogOptions {
	title, filter, _ := audioOpenLabels(language)
	extensions := []string{strings.TrimPrefix(dropDSFExtension, ".")}
	for ext := range maps.Keys(localAudioExtensions) {
		extensions = append(extensions, strings.TrimPrefix(ext, "."))
	}
	slices.Sort(extensions)
	return mygo.OpenDialogOptions{
		Parent: win, Title: title, Multiple: true,
		Filters: []mygo.FileFilter{{Name: filter, Extensions: extensions}},
	}
}

// OpenAudioFiles opens the native picker without accepting any paths from the page.
func (l *DesktopLifecycle) OpenAudioFiles(ctx context.Context) error {
	var picker *audioFileDialog
	if err := l.call(ctx, true, func() error {
		picker = l.beginAudioFileDialog()
		return nil
	}); err != nil || picker == nil {
		return err
	}
	return l.runAudioFileDialog(picker)
}

// Called on the main thread. Repeated shortcuts share one modal picker.
func (l *DesktopLifecycle) beginAudioFileDialog() *audioFileDialog {
	if l.audioPickerOpen || !l.state.ready() || l.main == nil || l.main.IsDestroyed() {
		return nil
	}
	l.audioPickerOpen = true
	return &audioFileDialog{
		owner: l.state.owner, epoch: l.traySession.state.Epoch,
		opts: audioOpenDialogOptions(l.main, mygo.App.Locale()),
	}
}

func (l *DesktopLifecycle) runAudioFileDialog(picker *audioFileDialog) error {
	paths, err := mygo.Dialog.Open(picker.opts)
	var result error
	mygo.RunOnMain(func() {
		l.audioPickerOpen = false
		// A picker must not deliver its selection to a replacement renderer.
		if !l.ownsAudioFileDialog(picker) {
			return
		}
		if err != nil {
			result = errAudioDrop
			return
		}
		result = l.queueAudioPaths(paths, false)
	})
	return result
}

func (l *DesktopLifecycle) ownsAudioFileDialog(picker *audioFileDialog) bool {
	return l.state.owns(picker.owner) && l.traySession.state.Epoch == picker.epoch
}

func (l *DesktopLifecycle) installAudioFileMenu() {
	if runtime.GOOS != "darwin" {
		return
	}
	open := &mygo.MenuItem{Accelerator: "CmdOrCtrl+O", Disabled: true, Click: l.openAudioFromMenu}
	l.audioFileMenuItem = open
	title, _, _ := audioOpenLabels(mygo.App.Locale())
	open.Label = title + "…"
	mygo.App.SetMenu(mygo.NewMenu([]*mygo.MenuItem{
		{Role: mygo.RoleAppMenu},
		{Role: mygo.RoleFileMenu, Submenu: []*mygo.MenuItem{open, mygo.Separator(), {Role: mygo.RoleClose}}},
		{Role: mygo.RoleEditMenu},
		{Role: mygo.RoleViewMenu},
		{Role: mygo.RoleWindowMenu},
	}))
}

func (l *DesktopLifecycle) syncAudioFileMenu() {
	if item := l.audioFileMenuItem; item != nil {
		title, _, _ := audioOpenLabels(mygo.App.Locale())
		item.SetLabel(title + "…")
		item.SetEnabled(l.state.ready())
	}
}

func (l *DesktopLifecycle) openAudioFromMenu(_ *mygo.MenuItem, _ *mygo.Window) {
	picker := l.beginAudioFileDialog()
	if picker == nil {
		return
	}
	l.show()
	_, _, failure := audioOpenLabels(mygo.App.Locale())
	go func() {
		if err := l.runAudioFileDialog(picker); err != nil {
			_, _ = mygo.Dialog.Message(mygo.MessageOptions{
				Parent: picker.opts.Parent, Type: mygo.MessageError, Message: failure,
			})
		}
	}()
}
