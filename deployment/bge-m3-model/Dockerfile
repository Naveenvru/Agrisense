FROM python:3.11-slim-bookworm

ARG MODEL_REVISION=5617a9f61b028005a4858fdac845db406aefb181
LABEL org.opencontainers.image.title="AgriSense BGE-M3 model assets" \
      org.opencontainers.image.description="Pinned BAAI/bge-m3 multilingual embedding weights" \
      org.opencontainers.image.source="https://huggingface.co/BAAI/bge-m3" \
      org.opencontainers.image.licenses="MIT"

RUN python -m pip install --no-cache-dir "huggingface_hub[hf_xet]>=0.32,<1.0" && \
    python -c "from huggingface_hub import snapshot_download; snapshot_download(repo_id='BAAI/bge-m3', revision='${MODEL_REVISION}', local_dir='/opt/bge-m3', allow_patterns=['1_Pooling/config.json','config.json','config_sentence_transformers.json','modules.json','pytorch_model.bin','sentence_bert_config.json','sentencepiece.bpe.model','special_tokens_map.json','tokenizer.json','tokenizer_config.json'])"

COPY MODEL-LICENSE.txt /opt/bge-m3/MODEL-LICENSE.txt

CMD ["python", "-c", "import time; time.sleep(2147483647)"]
