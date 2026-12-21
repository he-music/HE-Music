// Package metadatadigest computes the metadata baseline and legacy online match key.
package metadatadigest

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
)

var (
	ErrEmpty   = errors.New("empty metadata source")
	ErrChanged = errors.New("metadata source changed")
)

// SHA256 computes the metadata baseline with constant memory and preserves the file offset.
// The caller owns grant/ref validation, identity locking and final lease validation.
func SHA256(ctx context.Context, file *os.File) (string, error) {
	before, err := file.Stat()
	if err != nil {
		return "", err
	}
	if before.Size() <= 0 {
		return "", ErrEmpty
	}
	sha := sha256.New()
	buffer := make([]byte, 32<<10)
	for offset := int64(0); offset < before.Size(); {
		if err := ctx.Err(); err != nil {
			return "", err
		}
		size := min(int64(len(buffer)), before.Size()-offset)
		n, err := file.ReadAt(buffer[:size], offset)
		if n != int(size) {
			return "", io.ErrUnexpectedEOF
		}
		if err != nil && !errors.Is(err, io.EOF) {
			return "", err
		}
		sha.Write(buffer[:n])
		offset += int64(n)
	}
	after, err := file.Stat()
	if err != nil {
		return "", err
	}
	if !os.SameFile(before, after) || before.Size() != after.Size() || !before.ModTime().Equal(after.ModTime()) || before.Mode() != after.Mode() {
		return "", ErrChanged
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	return hex.EncodeToString(sha.Sum(nil)), nil
}
