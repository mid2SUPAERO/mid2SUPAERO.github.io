# Variational autoencoders, drawn on an Ashby map

An interactive, Distill-style explainer of the VAE. It goes through the generative model, the ELBO, amortised
inference, the reparameterisation trick, the closed-form KL, the loss and the β trade-off. Every step runs on the
22-material stiffness–density dataset of *Ashby's Maps, Renewed*, and the trained networks run in the reader's browser.

## Files

| File | What it is |
|---|---|
| `index.html` | The whole page: text, CSS, maths and figure code. |
| `models.json` | The 22 materials plus five trained VAEs (encoder and decoder weights, codes, loss curves), one per β. |
| `tools/train_vae_multi.py` | Training script: the book's recipe (`tools/train_vae.py`), with the encoder exported too. |
| `tools/build_models.py` | Packs the trained networks into `models.json`. |
| `tools/retrain.sh` | Retrains all five networks and rebuilds `models.json`. |

## Adding it to a site

Copy the folder anywhere on the site, e.g. `book/vae-explainer/`, and keep `index.html` and `models.json` side by side.
The page fetches `models.json` by relative path, so it must be **served over HTTP**: GitHub Pages works as it is.
Opening the file straight from disk (`file://`) blocks that fetch. To preview it locally:

```bash
python3 -m http.server 8000   # then open http://localhost:8000/
```

Libraries come from CDNs: d3 7.8.5 and KaTeX 0.16.9 from cdnjs, plus the Inter and Source Serif 4 fonts from Google Fonts.
To host them yourself, replace the three `<script>` tags and the stylesheet links at the top and bottom of `index.html`.

To match your book's look, edit the CSS variables at the top of `index.html` (`--bg`, `--ink`, `--accent`, `--serif`…).
The family colours are in the `FAM` object in the script. Dark mode follows the reader's system setting.

## Reproducing the networks

```bash
pip install numpy autograd
./tools/retrain.sh
```

Architecture: 2 → 250 ReLU → (μ, log σ²) ∈ ℝ²+ℝ² encoder; 2 → 250 ReLU → 2 sigmoid decoder. Adam, learning rate 2×10⁻³,
10,000 full-batch steps, one ε per material per step. β ∈ {0, 4.5×10⁻⁵, 10⁻³, 10⁻², 10⁻¹}. Seed 3 reproduces the
book's β = 4.5×10⁻⁵ network: mean training-set error 3.5 % on E and 4.5 % on ρ.

## Credits

- Storyline and notation: M. N. Bernstein, *Variational autoencoders* (2023), https://mbernste.github.io/posts/vae/
- Data, normalisation, loss and latent search: *Ashby's Maps, Renewed*, chapter 2 of *Materials & the Environment*;
  A. Cobo-Urios, Á. Silva-Vilela-Caridade and J. Morlier (ISAE-SUPAERO).
- ρ and E: CES/Granta values as tabulated in *Ashby's Maps, Renewed*.
- Method: D. P. Kingma and M. Welling, *Auto-Encoding Variational Bayes*, arXiv:1312.6114.
