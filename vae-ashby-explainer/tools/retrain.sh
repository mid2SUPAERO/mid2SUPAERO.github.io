#!/usr/bin/env bash
# Retrain the five networks (seed 3 reproduces the book's beta = 4.5e-5 network) and rebuild models.json.
# Needs: pip install numpy autograd   (about 10 s per network on a laptop)
set -e
cd "$(dirname "$0")"
for b in 0 4.5e-5 1e-3 1e-2 1e-1; do python3 train_vae_multi.py "$b" "b_$b.json" 3; done
python3 build_models.py
