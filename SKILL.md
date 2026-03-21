---
name: cerebral
description: "Intelligent Model Router - Routes queries to the best specialist AI model. Use /cerebral \"question\" in OpenClaw."
user-invocable: true
metadata: { "openclaw": { "emoji": "🧠", "requires": { "bins": ["ollama"] } } }
---

# Cerebral Skill

An intelligent router that analyzes queries and selects the best specialist model to answer them.

## Usage

```
/cerebral "your question here"
```

## Specialists

- **Qwen 2.5 Coder** - Code and programming
- **LLaVA** - Image and vision
- **Mistral** - Fast responses
- **Llama 3.1** - General knowledge
- **Nomic** - Semantic search

## Configuration

Modify `skill.json` to change routing logic or specialist assignments.
