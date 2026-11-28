---
name: deep-learning
description: Use when a task trains or fine-tunes a neural network (PyTorch, TensorFlow/Keras, Hugging Face transformers) for vision, text/NLP, time series, audio/vibration, tabular, anomaly detection or generative models, or when debugging training, GPU or data loader problems.
---

# Deep learning workflow

Reference: `knowledge/dl/training-checklist.md` and `knowledge/dl/fields.md` (per-field
architectures, data handling, metrics, pretrained models). Check `memory/RELEVANT-LESSONS.md`.

## 1. Check the machine first
`python -c "import torch; print(torch.__version__, torch.cuda.is_available())"` (or TF
equivalent). Record CPU/GPU, RAM, VRAM in `memory/TASK-MEMORY.md`. On CPU-only machines
plan for small models, transfer learning, fewer epochs, and say so in the plan.

## 2. Decide whether DL is the right tool
Tabular data with < ~100k rows: gradient boosting usually wins; try it as the baseline.
Images, audio, text, long sequences: DL with a PRETRAINED model is the default.

## 3. Data pipeline
- Split first (by group/subject/time where relevant); no augmentation on val/test.
- Normalize with statistics from the training split (or the pretrained model's own preprocessing).
- Inspect a batch visually / print shapes, dtypes, label distribution before training.
- DataLoader: `num_workers=0` on Windows when multiprocessing errors appear; `pin_memory` on GPU.

## 4. Train in stages
1. Overfit ONE small batch to near-zero loss (proves model + loss + labels are wired correctly).
2. Train with a validation loop, early stopping, checkpoint of the best validation model.
3. Learning rate: AdamW ~1e-3 from scratch, 1e-5..5e-5 for transformer fine-tuning; use a schedule.
4. Mixed precision on GPU; gradient clipping for RNN/transformers.
5. Log train/val loss and the target metric per epoch to `workspace/runs/` (CSV or TensorBoard).

## 5. Evaluate
Test once with the best checkpoint; metric per class/segment; confusion matrix; examples of
errors (images/texts) saved for the report. Compare with the baseline.

## 6. Deliver
`train.py`, `predict.py` (loads checkpoint, works on raw input), `requirements.txt` pinned
(torch build matters: CPU vs CUDA), model card section in DELIVERY.md (data, metric,
limitations), and the exact commands.

## Checklist
- [ ] `model.eval()` + `torch.no_grad()` at evaluation; `model.train()` back for training
- [ ] Same preprocessing at train and predict time (saved with the model)
- [ ] Seeds set (`torch.manual_seed`, numpy, random); deterministic flags if required
- [ ] Loss matches output: CrossEntropyLoss takes raw logits + class indices; BCEWithLogitsLoss takes logits
- [ ] No test data in normalization statistics, vocabulary or early stopping
