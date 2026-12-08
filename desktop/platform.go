package main

import (
	"context"
	"errors"
	"net/url"

	"github.com/egoist/mygo"
)

// DesktopPlatform exposes only the desktop capabilities implemented in M2.
type DesktopPlatform struct{}

// ReadClipboardText reads plain text from the system clipboard.
func (*DesktopPlatform) ReadClipboardText() string {
	return mygo.Clipboard.ReadText()
}

// OpenExternal opens HTTP(S) links in the system browser.
func (*DesktopPlatform) OpenExternal(rawURL string) error {
	parsed, err := url.Parse(rawURL)
	if err != nil || parsed.Host == "" || (parsed.Scheme != "https" && parsed.Scheme != "http") {
		return errors.New("external links must use HTTP or HTTPS")
	}
	return mygo.Shell.OpenExternal(parsed.String())
}

// IsFullScreen reports the native state of the window hosting the caller.
func (*DesktopPlatform) IsFullScreen(ctx context.Context) bool {
	win := mygo.CallerWindow(ctx)
	return win != nil && win.IsFullScreen()
}

// ExitFullScreenIfActive leaves the caller's window full screen only if it was active.
func (*DesktopPlatform) ExitFullScreenIfActive(ctx context.Context) bool {
	win := mygo.CallerWindow(ctx)
	if win == nil || !win.IsFullScreen() {
		return false
	}
	win.SetFullScreen(false)
	return true
}

var (
	windowMaximized  = mygo.NewEvent[bool]("desktop:window-maximized")
	windowFullscreen = mygo.NewEvent[bool]("desktop:window-fullscreen")
)

func init() {
	mygo.Bind(&DesktopPlatform{})
	mygo.App.OnWindowCreated(func(win *mygo.Window) {
		offMax := win.OnMaximize(func() { _ = windowMaximized.EmitPage(win.Page(), true) })
		offRestore := win.OnUnmaximize(func() { _ = windowMaximized.EmitPage(win.Page(), false) })
		offEnter := win.OnEnterFullScreen(func() { _ = windowFullscreen.EmitPage(win.Page(), true) })
		offLeave := win.OnLeaveFullScreen(func() { _ = windowFullscreen.EmitPage(win.Page(), false) })
		win.OnClosed(func() {
			offMax()
			offRestore()
			offEnter()
			offLeave()
		})
	})
	// M2 has no tray or dock activation flow; closing the last window must exit.
	mygo.App.OnWindowAllClosed(func() { mygo.App.Quit() })
}
