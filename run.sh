#!/bin/bash
# Cerebral OpenClaw Skill - Intelligent Model Router

set -e

# Activate virtual environment
source /Users/bulmanik/clawd/cerebral_env/bin/activate

# Get the query from arguments
QUERY="$@"

if [ -z "$QUERY" ]; then
    echo "🧠 Cerebral - Intelligent Model Router"
    echo "Usage: cerebral <query>"
    echo ""
    python3 /Users/bulmanik/clawd/cerebral.py --models
    exit 0
fi

# Route to Cerebral
python3 /Users/bulmanik/clawd/cerebral.py "$QUERY"
