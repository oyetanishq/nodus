package main

import (
	"log"
	"os"
	"time"

	"github.com/oyetanishq/nodus/backend/config"
	"github.com/oyetanishq/nodus/backend/database"
	"github.com/oyetanishq/nodus/backend/router"

	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"
	"github.com/joho/godotenv"
)

func main() {
	if err := godotenv.Load(); err != nil {
        log.Println("No .env file found, relying on environment variables")
    }

	database.InitDB()
    database.Migrate()

	// Periodically remove stale sessions so the table never grows unbounded.
	go database.StartSessionCleanup(24*time.Hour, 1*time.Hour)

	r := gin.Default()
	r.Use(cors.New(cors.Config{
		AllowOrigins:     config.AllowedOrigins,
		AllowMethods:     []string{"GET", "POST", "PUT", "DELETE", "OPTIONS"},
		AllowHeaders:     []string{"Origin", "Content-Type", "Authorization"},
		ExposeHeaders:    []string{"Content-Length"},
		AllowCredentials: true,
	}))

    router.SetupHomeRoutes(r)

	port := os.Getenv("PORT")
	if port == "" {
		port = "3000"
	}

    if err := r.Run(":" + port); err != nil {
        log.Fatalf("Failed to run server: %v", err)
    }
}
