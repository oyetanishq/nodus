package ws

import (
	wsController "github.com/oyetanishq/nodus/backend/controller/ws"

	"github.com/gin-gonic/gin"
)

func SetupWSRoutes(r *gin.RouterGroup) {
	r.GET("ws/:code", wsController.Connect)
}
