# Cerebral - Intelligent Model Router

An OpenClaw skill that analyzes queries and intelligently routes them to the best specialist AI model.

## Installation

Install as an OpenClaw skill:

```bash
# Copy to OpenClaw skills directory
cp -r . ~/.openclaw/skills/cerebral/

# Or let OpenClaw auto-install from marketplace
/install-skill cerebral
```

## Usage

### In OpenClaw/Telegram

```bash
/cerebral "write a python function"
/cerebral "explain machine learning"
/cerebral "analyze this code"
```

### From Command Line

```bash
bash ~/.openclaw/skills/cerebral/run.sh "your query"
```

### With Ollama Directly

```bash
ollama run cerebral "your query"
```

## How It Works

Cerebral analyzes your query and routes it to the best specialist model:

- **Code** → Qwen 2.5 Coder 14B (programming expert)
- **Vision** → LLaVA 13B (image analysis)
- **Speed** → Mistral 7B (fast responses)
- **General** → Llama 3.1 8B (balanced knowledge)
- **Embeddings** → Nomic Embeddings (semantic search)

## Requirements

- Ollama
- OpenClaw
- 20GB disk space for models (auto-downloads)

## Configuration

Edit `skill.json` to customize:
- Model selections
- Confidence thresholds
- Specialist assignments

## License

MIT - Use freely
