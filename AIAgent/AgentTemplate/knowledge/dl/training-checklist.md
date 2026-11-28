# Deep learning training checklist and debugging

## Wiring checks (before long training)
- Print one batch: shapes, dtypes, value ranges, labels. Images: C,H,W order for PyTorch;
  value range matches the pretrained model's normalization.
- Loss/output pairing: `CrossEntropyLoss` <- raw logits [N, C] + int64 class indices [N];
  `BCEWithLogitsLoss` <- logits + float targets (multi-label); `MSELoss`/`HuberLoss` for regression.
  Never apply softmax/sigmoid before these losses.
- Overfit a single batch to ~0 loss. If it can't, the bug is in the model, loss, or labels.
- Initial loss sanity: for C balanced classes, CE starts near ln(C).

## Training loop essentials (PyTorch)
```python
torch.manual_seed(42); np.random.seed(42); random.seed(42)
device = 'cuda' if torch.cuda.is_available() else 'cpu'
model.to(device)
opt = torch.optim.AdamW(model.parameters(), lr=1e-3, weight_decay=1e-2)
sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=1e-3, total_steps=epochs * len(train_dl))
best = float('inf')
for epoch in range(epochs):
    model.train()
    for xb, yb in train_dl:
        xb, yb = xb.to(device), yb.to(device)
        opt.zero_grad(set_to_none=True)
        loss = loss_fn(model(xb), yb)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step(); sched.step()
    model.eval()
    with torch.no_grad():
        val = sum(loss_fn(model(x.to(device)), y.to(device)).item() for x, y in val_dl) / len(val_dl)
    if val < best: best = val; torch.save(model.state_dict(), 'workspace/models/best.pt')
```

## Symptoms -> causes
| Symptom | Likely cause |
|---|---|
| loss NaN | LR too high, log(0), fp16 overflow (use GradScaler/bf16), bad input values |
| loss flat from the start | LR too low/high, labels shuffled vs inputs, frozen layers, wrong loss |
| train good, val bad | overfitting: augment, regularize, smaller model, more data, early stop; or train/val distribution shift |
| val better than train | dropout/augmentation in train only (normal), or leakage into val |
| accuracy = majority class | class imbalance: weighted loss, balanced sampler, check labels |
| CUDA out of memory | smaller batch, gradient accumulation, mixed precision, shorter sequences |
| DataLoader hangs on Windows | `num_workers=0` or guard with `if __name__ == '__main__':` |
| results differ between runs | seeds, nondeterministic cuDNN (`torch.backends.cudnn.deterministic = True`) |
| eval worse than during training | forgot `model.eval()` (BatchNorm/Dropout) or different preprocessing at inference |

## Transfer learning recipe
Load pretrained weights, replace the head, train the head with the backbone frozen (few
epochs, LR 1e-3), then unfreeze and fine-tune all with LR 1e-5..1e-4 and a schedule. Use the
pretrained model's exact preprocessing (e.g. `torchvision` weights `.transforms()`, HF
`AutoProcessor`/`AutoTokenizer`).

## Saving for inference
Save `state_dict` + a config (class names, preprocessing, input size, model name). Load with
the same code in `predict.py`. For deployment consider ONNX export and test that outputs match.
