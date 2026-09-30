# Paper draft

Working title: **Forecasting mangrove loss across India's coasts: honest validation,
explanations and a Sentinel-2 forward test.**

| File | Content |
|---|---|
| `draft.md` | The paper text (introduction, results narrative, discussion) |
| `methods.md` | Data, labels, features, models, validation and references |
| `results.md` | All result tables, **generated** by `python -m historical.report` |

Regenerate the tables after re-running the pipeline:

```bash
cd mangrove_loss_prediction
python -m historical.run            # belt models
python -m historical.run --national # cross-belt transfer
python -m historical.sentinel --belts all
python -m historical.cnn --belts all
python -m historical.report         # -> docs/paper/results.md
```

The two research questions from the project plan are both answered here:
spatial vs random cross-validation (Table 3), and radar vs optical detection in the
monsoon (live tracker, pass log and alert evidence; see `draft.md` §5).
