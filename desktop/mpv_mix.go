package main

import (
	"context"
	"math"
	"strconv"
	"time"
)

type MpvDeckRef struct {
	Lifecycle uint64 `json:"lifecycle"`
	Session   uint64 `json:"session"`
}

type mpvMixFade struct {
	start              time.Time
	duration           time.Duration
	outgoing, incoming MpvDeckRef
}

const mpvMixDuration = 4 * time.Second

// 主副实例的生命周期分别为偶数和奇数，事件和命令可沿用同一绑定。
func (p *MpvPlayback) deckSession(lifecycle uint64) *mpvSession {
	if p.alternate != nil && lifecycle%2 == 1 {
		return &p.alternate.session
	}
	return &p.session
}

func (p *MpvPlayback) InitializeAlternate(ctx context.Context) (MpvSnapshot, error) {
	if p.alternate == nil {
		return MpvSnapshot{}, mpvFail("engine", "alternate deck unavailable")
	}
	return p.alternate.Initialize(ctx)
}

func (s *mpvSession) applyVolumeLocked(volume, attenuation float64) error {
	// mpv 的实际振幅为 (volume/100)³，快照和混音保持线性增益。
	value := strconv.FormatFloat(100*math.Cbrt(volume*(1-attenuation)), 'f', 6, 64)
	return mpvResult("volume", s.api.setPropertyString(s.handle, "volume", value))
}

func (s *mpvSession) setMixAttenuationLocked(attenuation float64) error {
	if err := s.applyVolumeLocked(s.snapshot.Volume, attenuation); err != nil {
		return err
	}
	s.mixAttenuation = attenuation
	return nil
}

func (p *MpvPlayback) SetMixMuted(ctx context.Context, deck MpvDeckRef, muted bool) error {
	return p.withSession(ctx, deck.Lifecycle, deck.Session, func(s *mpvSession) error {
		attenuation := 0.0
		if muted {
			attenuation = 1
		}
		s.mixFade = nil
		return s.setMixAttenuationLocked(attenuation)
	})
}

func (p *MpvPlayback) StartMixFade(ctx context.Context, outgoing, incoming MpvDeckRef) error {
	if err := p.authorized(ctx); err != nil {
		return err
	}
	if p.alternate == nil || outgoing.Lifecycle%2 == incoming.Lifecycle%2 {
		return mpvFail("engine", "invalid mix decks")
	}
	out, in := p.deckSession(outgoing.Lifecycle), p.deckSession(incoming.Lifecycle)
	unlock := lockMpvDecks(out, in, outgoing.Lifecycle)
	defer unlock()
	if err := out.validLocked(ctx, outgoing.Lifecycle, outgoing.Session); err != nil {
		return err
	}
	if err := in.validLocked(ctx, incoming.Lifecycle, incoming.Session); err != nil {
		return err
	}
	if outgoing.Session == 0 || incoming.Session == 0 || out.snapshot.State != "playing" ||
		in.snapshot.State != "playing" || in.mixAttenuation != 1 || out.mixAttenuation != 0 {
		return mpvFail("engine", "mix decks not ready")
	}
	position, err := out.api.number(out.handle, "time-pos")
	if err != nil {
		position = out.snapshot.Position
	}
	remaining := out.snapshot.Duration - position
	if !finiteMpv(remaining) || remaining < 3 {
		return mpvFail("engine", "mix started too late")
	}
	fade := &mpvMixFade{
		start: time.Now(), duration: min(mpvMixDuration, time.Duration(remaining*float64(time.Second))),
		outgoing: outgoing, incoming: incoming,
	}
	out.mixFade, in.mixFade = fade, fade
	go fade.run(out.runContext, in.runContext, out, in)
	return nil
}

func lockMpvDecks(out, in *mpvSession, outgoingLifecycle uint64) func() {
	first, second := out, in
	if outgoingLifecycle%2 == 1 {
		first, second = in, out
	}
	first.mu.Lock()
	second.mu.Lock()
	return func() {
		second.mu.Unlock()
		first.mu.Unlock()
	}
}

func (f *mpvMixFade) run(outContext, inContext context.Context, out, in *mpvSession) {
	ticker := time.NewTicker(20 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-outContext.Done():
		case <-inContext.Done():
		case <-ticker.C:
		}
		if !f.advance(out, in) {
			return
		}
	}
}

func (f *mpvMixFade) advance(out, in *mpvSession) bool {
	unlock := lockMpvDecks(out, in, f.outgoing.Lifecycle)
	defer unlock()
	outValid := out.ownsMixFadeLocked(f, f.outgoing)
	inValid := in.ownsMixFadeLocked(f, f.incoming)
	progress := min(1, float64(time.Since(f.start))/float64(f.duration))
	if outValid && inValid && out.snapshot.State == "playing" && in.snapshot.State == "playing" && progress < 1 {
		if out.setMixAttenuationLocked(progress) == nil && in.setMixAttenuationLocked(1-progress) == nil {
			return true
		}
	}
	if outValid {
		out.mixFade = nil
		if inValid {
			out.intent = false
			_ = out.setMixAttenuationLocked(1)
			_ = out.pauseLocked(true)
		} else {
			_ = out.setMixAttenuationLocked(0)
		}
	}
	if inValid {
		in.mixFade = nil
		_ = in.setMixAttenuationLocked(0)
	}
	return false
}

func (s *mpvSession) ownsMixFadeLocked(fade *mpvMixFade, deck MpvDeckRef) bool {
	return s.mixFade == fade && s.validLocked(s.owner, deck.Lifecycle, deck.Session) == nil
}
