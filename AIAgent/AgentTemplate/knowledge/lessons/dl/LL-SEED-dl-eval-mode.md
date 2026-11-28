---
id: LL-SEED-dl-eval-mode
domain: dl
tags: [pytorch, model.eval, inference, dropout, batchnorm, predict, no_grad, evaluation, checkpoint]
severity: medium
status: approved
source_task: template-seed
probe_task: "Write a predict script that loads a trained PyTorch image classifier checkpoint and classifies new images"
probe_expect: [model.eval, no_grad, preprocessing]
---
# Call model.eval() and torch.no_grad() at inference, with the training preprocessing

**Trigger:** evaluating or serving a PyTorch model with Dropout or BatchNorm layers.
**Mistake:** predictions differed run to run and were worse than validation scores.
**Root cause:** the model stayed in train mode (dropout active, batch statistics updated) and the predict script
used a different resize/normalization than training.
**Do instead:** `model.eval()` + `with torch.no_grad():`; save the preprocessing (input size, mean/std, class names)
with the checkpoint and reuse the same transform in predict.py.
**Check:** predicting the validation set with predict.py reproduces the validation metric.
