package database

import (
	"log"
	"time"

	"github.com/oyetanishq/nodus/backend/model"
)

// StartSessionCleanup periodically deletes sessions older than ttl. It is meant
// to be launched in its own goroutine (e.g. go StartSessionCleanup(24h, 1h))
// so it never blocks server startup. It runs one sweep immediately, then on
// each tick of interval.
func StartSessionCleanup(ttl, interval time.Duration) {
	sweep := func() {
		cutoff := time.Now().Add(-ttl)
		result := DB.Where("created_at < ?", cutoff).Delete(&model.Session{})
		if result.Error != nil {
			log.Printf("session cleanup failed: %v", result.Error)
		} else if result.RowsAffected > 0 {
			log.Printf("session cleanup removed %d stale session(s)", result.RowsAffected)
		}
	}

	sweep()
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for range ticker.C {
		sweep()
	}
}
