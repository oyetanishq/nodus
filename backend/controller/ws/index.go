package ws

import (
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"

	"github.com/oyetanishq/nodus/backend/config"
	"github.com/oyetanishq/nodus/backend/database"
	"github.com/oyetanishq/nodus/backend/hub"
	"github.com/oyetanishq/nodus/backend/model"
)

var upgrader = websocket.Upgrader{
	ReadBufferSize:  1024,
	WriteBufferSize: 1024,
	CheckOrigin: func(r *http.Request) bool {
		return config.IsAllowedOrigin(r.Header.Get("Origin"))
	},
}

// Connect validates the session code, upgrades the request to a websocket, and
// registers the connection with the signaling hub.
func Connect(c *gin.Context) {
	code := strings.ToLower(c.Param("code"))

	if utf8.RuneCountInString(code) != 6 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid session id format"})
		return
	}

	var session model.Session
	if err := database.DB.Where("id = ?", code).First(&session).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Session not found"})
		return
	}

	cid := c.Query("cid")

	conn, err := upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		// Upgrade already wrote an error response.
		return
	}

	hub.H.Join(code, cid, conn)
}
