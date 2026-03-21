---
name: cerebral
description: "Cerebral - Intelligent Model Router. Routes queries to the best specialist AI model (code, vision, speed, general). Use when: you want intelligent model selection, expert recommendations, or multi-model analysis. Works with local + cloud models."
homepage: https://github.com/openclaw/cerebral
user-invocable: true
metadata: { "openclaw": { "emoji": "🧠", "requires": { "bins": ["ollama"] }, "models": true } }
---

# Cerebral - Intelligent Model Router

Your personal AI thought-partner that analyzes queries and routes them to the best specialist model.

## When to Use

✅ **USE this skill when:**

- "Ask Cerebral about [topic]" — get intelligent routing
- "Cerebral, analyze this code" — code specialist
- "Route to best model for [query]" — smart selection
- "Cerebral thinks..." — get model recommendations
- "Which model for [task]?" — model selection advice

## When NOT to Use

❌ **DON'T use this skill when:**

- You want a specific model directly → use `ollama run [model]`
- You need instant answers → use direct model calls
- You're doing heavy computation → use Nemotron cloud directly

## Commands

### Route Query to Best Model

```bash
# Ask Cerebral anything - it will route intelligently
cerebral "write a python function"
cerebral "explain quantum computing"
cerebral "analyze this image"
```

### Direct Ollama Call

```bash
# Use Cerebral as an Ollama model
ollama run cerebral "your question"

# Show all available models
ollama run cerebral "what models do you have?"
```

### View All Models

```bash
# See all specialist models
cerebral --models

# Show routing info
cerebral --help
```

## Model Specialties

Cerebral intelligently routes to these specialists:

| Keyword | Best Model | Best For |
|---------|-----------|----------|
| Code, Python, JavaScript, function | **Qwen 2.5 Coder 14B** | Programming, debugging |
| Image, photo, visual, analyze | **LLaVA 13B** | Vision, image analysis |
| Quick, fast, brief, TLDR | **Mistral 7B** | Speed-critical tasks |
| Embedding, similarity, semantic | **Nomic Embeddings** | Search, clustering |
| General, reasoning, explain | **Llama 3.1 8B** | Balanced intelligence |
| Heavy reasoning, enterprise | **Nemotron-3-super:cloud** | Complex analysis |

## Examples

### Code Question
```bash
cerebral "write a fibonacci function in python"
# Routes to: Qwen 2.5 Coder 14B
# Output: Full implementation + explanation
```

### General Knowledge
```bash
cerebral "what is machine learning?"
# Routes to: Mistral 7B (fast) or Llama 3.1 8B (detailed)
# Output: Clear explanation
```

### Quick Answer
```bash
cerebral "quick answer: what year was Python released?"
# Routes to: Mistral 7B
# Output: Fast, concise response
```

### Model Recommendation
```bash
ollama run cerebral "I need to build an image classifier. Which model should I use?"
# Routes to: Cerebral (advisor)
# Output: Recommendation + reasoning
```

## Features

- 🧠 **Intelligent Routing** — Analyzes queries, picks best model
- 🎯 **Confidence Scores** — Shows how confident in routing
- 📊 **Model Info** — Displays which model was used
- ⚡ **Fast** — Local models, no API latency
- 🌐 **Cloud Support** — Can use Nemotron-3-super:cloud for heavy tasks
- 📚 **All Models** — Access 5 local + 1 cloud specialist

## Integration with OpenClaw

### In Discord/Telegram
```
@Cerebral what's the best way to learn programming?
/cerebral write a hello world program
```

### In Terminal
```bash
/cerebral "analyze this code"
cerebral --models
```

## Files

- **Ollama Model:** `cerebral:latest`
- **Python Script:** `/Users/bulmanik/clawd/cerebral.py`
- **Guide:** `/Users/bulmanik/clawd/SMART_ROUTER_GUIDE.md`

## Troubleshooting

**"Ollama not found"**
- Make sure Ollama is running: `ollama serve`
- Check: `ollama list` (should show cerebral:latest)

**"Model X not found"**
- Pull missing model: `ollama pull [model-name]`
- View available: `ollama list`

**Timeout on heavy models**
- Larger models may take time
- Mistral 7B is fastest
- Qwen 14B good balance of speed/quality

## Pro Tips

1. **Start with Cerebral** for recommendations, then use specialist models directly
2. **Add context** — More detail = better routing decisions
3. **Use keywords** — "code", "image", "quick" help routing
4. **Check confidence** — Low confidence? Ask more specifically
5. **Batch queries** — Route multiple related questions to same model

## Routing Rules

Cerebral analyzes:
- Keywords in query (code, image, fast, etc.)
- Query complexity (simple vs. reasoning-heavy)
- Task type (generation, analysis, search, etc.)
- Confidence in recommendation

Then selects the model with best score.

## Next Steps

- Try: `ollama run cerebral "what can you do?"`
- Explore models: `cerebral --models`
- Use directly: `cerebral "your question"`
- Integrate with OpenClaw: `/cerebral query`
