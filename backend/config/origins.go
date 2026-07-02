package config

// AllowedOrigins is the shared allow-list used by both the HTTP CORS middleware
// and the WebSocket upgrader. Keeping a single source prevents the two from drifting.
var AllowedOrigins = []string{
	"https://nodus.tanishqsingh.com",
	"https://nodus-puce.vercel.app",
	"http://localhost:5173",
	"http://localhost:4173",
	"http://localhost:3000",
}

// IsAllowedOrigin reports whether the given Origin header value is permitted.
// An empty origin (e.g. non-browser clients / same-origin requests) is allowed.
func IsAllowedOrigin(origin string) bool {
	if origin == "" {
		return true
	}
	for _, o := range AllowedOrigins {
		if o == origin {
			return true
		}
	}
	return false
}
