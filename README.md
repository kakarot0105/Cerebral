# Cerebral - Intelligent Model Router Skill

A powerful OpenClaw skill that intelligently routes your queries to the best specialist AI model.

## Installation

The skill is already installed at `~/.openclaw/skills/cerebral/`

## Quick Start

### Use as OpenClaw Skill

```bash
# Ask Cerebral anything
/cerebral "write a python function to calculate factorial"

# Get model recommendations
/cerebral "which model is best for image analysis?"

# View all models
/cerebral --models
```

### Use Directly

```bash
# Run the skill script
~/.openclaw/skills/cerebral/run.sh "your query"

# Or use the Python CLI
python3 /Users/bulmanik/clawd/cerebral.py "your query"

# Or use Ollama directly
ollama run cerebral "your query"
```

## What It Does

Cerebral analyzes your query and intelligently routes it to the best specialist model:

```
Your Query
    ↓
Cerebral (Analysis)
    ↓
Routing Decision
    ↓
Best Model Selected
    ↓
Result + Confidence Score
```

## Specialist Models

| Task | Best Model | Speed | Quality |
|------|-----------|-------|---------|
| **Code/Programming** | Qwen 2.5 Coder 14B | Medium | Excellent |
| **Image Analysis** | LLaVA 13B | Medium | Excellent |
| **Speed Critical** | Mistral 7B | Very Fast | Good |
| **Semantic Search** | Nomic Embeddings | Very Fast | Excellent |
| **General Questions** | Llama 3.1 8B | Fast | Excellent |
| **Heavy Reasoning** | Nemotron-3-super:cloud | Medium | Expert |

## Examples

### Example 1: Code Help
```bash
$ /cerebral "write a function to reverse a list in python"

🎯 Routing: write a function to reverse a list in python...
🤖 Using: Qwen 2.5 Coder 14B
---

Here's a simple way to reverse a list in Python...
[code response]
───────────────────────────────────
📊 Model: Qwen 2.5 Coder 14B | Confidence: 100%
```

### Example 2: General Knowledge
```bash
$ /cerebral "explain photosynthesis"

🎯 Routing: explain photosynthesis...
🤖 Using: Mistral 7B
---

Photosynthesis is a process by which plants...
[explanation]
───────────────────────────────────
📊 Model: Mistral 7B | Confidence: 50%
```

### Example 3: Quick Question
```bash
$ /cerebral "quick: what is the capital of France?"

🎯 Routing: quick: what is the capital of France?...
🤖 Using: Mistral 7B
---

Paris
───────────────────────────────────
📊 Model: Mistral 7B | Confidence: 80%
```

## Routing Logic

Cerebral analyzes:

1. **Keywords** — Detects task type (code, image, speed, etc.)
2. **Intent** — Understands what you're trying to do
3. **Complexity** — Judges reasoning difficulty
4. **Preferences** — Applies your speed/quality preferences

Then scores all models and selects the best match.

## Files

```
~/.openclaw/skills/cerebral/
├── SKILL.md           # OpenClaw documentation
├── run.sh             # OpenClaw wrapper script
├── skill.json         # Metadata
└── README.md          # This file

/Users/bulmanik/clawd/
├── cerebral.py        # Main Python script
├── cerebral-modelfile # Ollama model definition
└── SMART_ROUTER_GUIDE.md  # Comprehensive guide
```

## Configuration

### Adjust Timeout
Edit `cerebral.py` and change:
```python
timeout=300,  # 5 minutes → change to 600 for 10 minutes
```

### Add Custom Routing Rules
Edit `ROUTING_RULES` in `cerebral.py`:
```python
"my-task": {
    "patterns": [r"my.*keyword"],
    "model": "model-name:version",
    "score": 8,
}
```

### Default Model
Change default fallback in `analyze_query()`:
```python
return "llama3.1:8b", 0.5  # Change first value
```

## Troubleshooting

### "Ollama not found"
```bash
# Start Ollama
ollama serve

# In another terminal, check
ollama list
```

### "Model not available"
```bash
# List installed models
ollama list

# Pull missing model
ollama pull qwen2.5-coder:14b
```

### Slow responses
- Use Mistral 7B instead (fastest)
- Check if Ollama is using GPU: `ollama list` shows GPU usage
- Use cloud model for heavy tasks: Nemotron-3-super:cloud

### Wrong model selected
- Be more specific in your query
- Add keywords: "quick", "code", "image", etc.
- View routing rules: Edit `cerebral.py` ROUTING_RULES

## Integration with OpenClaw

The skill integrates with OpenClaw CLI:

```bash
# Use in any OpenClaw context
/cerebral "query"

# Works on Discord, Telegram, etc.
@bot cerebral "analyze this code"

# Full power of OpenClaw
cerebral --models
```

## Performance

- **First call** — Loads model (may take 2-5 seconds)
- **Subsequent calls** — Instant (model cached in memory)
- **Large models** — Qwen 14B may take 5-10 seconds
- **Speed tasks** — Mistral 7B responds in <2 seconds

## Advanced Usage

### Chain Multiple Models
```bash
# Get recommendation from Cerebral, then use specific model
cerebral "which model for this Python code?"
ollama run qwen2.5-coder:14b "my code..."
```

### Batch Processing
```bash
# Route multiple related queries to same model
cerebral "write a function" # Selects Qwen
cerebral "write another function" # Also Qwen
```

### Confidence-Based Selection
Look at confidence score:
- **90-100%** — Very confident in routing
- **50-70%** — Moderate, could use either model
- **<50%** — Not sure, may give generic response

## API Integration (Future)

Cerebral can be integrated as:
- REST API endpoint
- Discord bot command
- Telegram bot command
- CLI tool (current)
- Python module import

## License

Part of your personal AI ecosystem. Feel free to modify and extend!

## Support

- 📖 Read SKILL.md for official OpenClaw documentation
- 📚 Check SMART_ROUTER_GUIDE.md for detailed guide
- 💬 Test: `/cerebral "what can you do?"`
- 🔧 Debug: `python3 cerebral.py --help`
