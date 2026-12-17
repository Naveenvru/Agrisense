# System requirements

- Windows 10/11 with WSL 2 and current Docker Desktop.
- Docker Compose v2.
- 64-bit CPU; no GPU required.
- At least 8 GB RAM for a small local deployment; allocate about 7.6 GB or more to Docker Desktop. More memory improves concurrent database and model use.
- At least 25 GB free disk space for application/database images and model weights; 40 GB is recommended for backups and updates.
- Internet access for the initial image and Qwen3 model downloads. After download, Ollama inference and BGE embeddings run locally.
- Port 8080 available for the frontend.

The model uses CPU inference and may respond slowly on low-power laptops. Keep the configured 2048-token context for the default memory budget.
