# Deep learning by field

## Computer vision
- Classification: pretrained ResNet-50 / EfficientNet / ConvNeXt / ViT (torchvision, timm).
  Augment: random resized crop, flip (if semantically valid), color jitter. Metric: accuracy,
  per-class recall. Small data (< 1k images): freeze backbone first.
- Object detection: YOLO (ultralytics) for speed, Faster R-CNN (torchvision) for accuracy.
  Labels in YOLO/COCO format; check box coordinate convention. Metric mAP@0.5:0.95.
- Segmentation: U-Net (segmentation_models_pytorch), Mask R-CNN for instances, SAM for
  zero-shot masks. Metric IoU/Dice; Dice + BCE loss for imbalance.
- Industrial visual inspection: few defects -> anomaly detection (PatchCore, PaDiM in
  anomalib) trained on good parts only.
- Split by object/part/batch, not by image, when several images show the same item.

## NLP / text
- Classification / NER: fine-tune `distilbert-base-uncased`, `bert-base`, multilingual
  `xlm-roberta-base`; Thai: WangchanBERTa (`airesearch/wangchanberta-base-att-spm-uncased`),
  tokenization with PyThaiNLP when word segmentation is needed.
- Hugging Face `Trainer` or a custom loop; max_length from the length distribution (95th pct).
- Semantic search / RAG: sentence-transformers embeddings (`all-MiniLM-L6-v2`, multilingual
  `paraphrase-multilingual-MiniLM-L12-v2`, `BAAI/bge-m3`), FAISS/Chroma, chunking by section.
- LLM use: prompt + few-shot first, evaluate on a labeled sample, fine-tune (LoRA/PEFT) only
  when needed. Never send confidential data to external APIs without approval.

## Time series and sequences
1D-CNN / TCN, LSTM/GRU for short sequences; transformers (PatchTST, TFT) for long horizons
with lots of data. Windowing: input length, horizon, stride; normalize per series with
training statistics; split by time.

## Audio and vibration signals
Resample to a fixed rate; features: log-mel spectrogram (audio), FFT bands, envelope spectrum,
RMS, kurtosis, crest factor (vibration). Models: 2D-CNN on spectrograms, 1D-CNN on raw
windows, pretrained audio models (PANNs, AST, wav2vec2 for speech). Augment: time shift,
noise, SpecAugment. Split by recording/machine.

## Tabular deep learning
Usually loses to gradient boosting; try TabNet/FT-Transformer only with large data or
when embedding categorical/text jointly. Always report the GBM baseline.

## Anomaly detection
Autoencoder (dense, conv or LSTM) trained on normal data; score = reconstruction error;
threshold from validation normals (e.g. 99th percentile) and checked on known anomalies.

## Recommendation
Two-tower / matrix factorization (implicit ALS) baseline, then sequence models (SASRec) for
session data. Evaluate on a time-based split with recall@k / NDCG@k.

## Graphs
GNNs (PyTorch Geometric / DGL): GCN/GraphSAGE/GAT for node classification and link prediction;
split edges carefully to avoid leakage.

## Generative
Diffusion (diffusers) for images, VAE for structured latent spaces, LLM fine-tuning with
LoRA for text. Evaluate with task-specific human/rubric checks.

## Reinforcement learning (rare in business tasks)
Stable-Baselines3 (PPO, SAC) with Gymnasium environments; validate the environment first.
