package metadatadigest

import (
	"os"
	"runtime"
	"testing"
)

func TestSHA256BoundedMemory(t *testing.T) {
	file, err := os.CreateTemp(t.TempDir(), "large-fixture")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	if err := file.Truncate(80 << 20); err != nil {
		t.Fatal(err)
	}
	runtime.GC()
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	got, err := SHA256(t.Context(), file)
	runtime.ReadMemStats(&after)
	if err != nil || len(got) != 64 {
		t.Fatalf("%+v %v", got, err)
	}
	if allocated := after.TotalAlloc - before.TotalAlloc; allocated > 1<<20 {
		t.Fatalf("allocated %d bytes for 80 MiB fixture", allocated)
	}
}
