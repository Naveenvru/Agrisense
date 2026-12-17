# Local AI models

## Chat generation

- Runtime: `ollama/ollama:0.40.22` (official Docker Hub image).
- Model: `qwen3:1.7b`, Q4_K_M quantization; download is about 1.4 GB. Ollama reports about 2.0 billion parameters; the model uses Apache License 2.0.
- Language capability: Qwen3 reports support for 119 languages and dialects, including Kannada. Quality depends on the question and retrieved evidence; review high-impact agronomic decisions with a local extension officer.
- Hardware: CPU inference is supported; a GPU is not required. Budget about 3 GB for the running Ollama process, plus about 2.6 GB for the AI service with neural BGE-M3 loaded. Runtime speed depends heavily on the CPU.
- Persistence: first startup downloads the model into the V4 `ollama_data` volume. The initializer skips the download when the model is already present. The runtime image alone does not contain the model weights.

Qwen3 1.7B was selected to fit the reported Docker Desktop memory budget. It is smaller and less capable than larger instruction models; the application uses retrieved agricultural passages and exposes citations separately.

## Neural embeddings

- Model: `BAAI/bge-m3`, pinned upstream revision `5617a9f61b028005a4858fdac845db406aefb181`.
- Distribution: `naveenvru/agrisense-bge-m3-model:v4` contains the upstream weights and tokenizer files. A one-shot initializer copies them into the persistent V4 `bge_m3_model_data` volume; AI mounts that volume read-only.
- Embeddings: neural sentence-transformers backend; 1024 dimensions; float16 inference on CPU.
- License: MIT. Attribution and model source are included in the model image.

The AI service health check fails unless neural BGE-M3 is active, the Chroma collection contains documents, and the configured Ollama model is available. Existing V4 Chroma collections are retained; when a new neural collection is selected, fallback documents are copied and re-embedded without deleting the source collection.

Ollama weights are not baked into another large image. The official `ollama/ollama:0.40.22` runtime, persistent `ollama_data` volume, and one-shot initializer are the distribution strategy. First startup downloads the selected model once; restarts reuse the volume.
