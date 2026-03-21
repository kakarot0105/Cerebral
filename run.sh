#!/bin/bash
# Cerebral OpenClaw Skill

QUERY="$@"

if [ -z "$QUERY" ]; then
    echo "🧠 Cerebral - Intelligent Model Router"
    echo "Usage: /cerebral <query>"
    exit 0
fi

# Route through Cerebral model
ollama run cerebral "$QUERY"
