# Model selection guide

## Tabular data
| Data | First choice | Then | Notes |
|---|---|---|---|
| < 1k rows | regularized linear/logistic regression, small trees | random forest | strong CV, avoid deep nets |
| 1k - 1M rows, mixed types | gradient boosting (LightGBM, XGBoost, CatBoost, sklearn HistGradientBoosting) | tuned GBM, stacking | CatBoost handles categoricals natively |
| many categorical with high cardinality | CatBoost, target encoding inside CV | embeddings (DL) | |
| need interpretability | logistic regression with splines, shallow tree, EBM (interpret) | GBM + SHAP | |
| very large (> 10M) | LightGBM / XGBoost with histogram, or linear on hashed features | DL | sample for experiments |

## Unsupervised
| Goal | Methods |
|---|---|
| segmentation | k-means (scaled numerical), k-prototypes (mixed), Gaussian mixture, HDBSCAN (unknown k, noise) |
| dimensionality reduction for viz | PCA first, then UMAP / t-SNE (visual only) |
| anomaly detection | Isolation Forest, Local Outlier Factor, robust z-score, autoencoder for high-dim signals |

## Time series forecasting
Seasonal-naive baseline -> ETS/ARIMA (statsmodels, statsforecast) for few series ->
gradient boosting with lag/rolling/calendar features for many related series -> global DL
(N-BEATS, TFT, PatchTST) only with lots of history. See `time-series.md`.

## Text
TF-IDF + logistic regression baseline -> sentence-embedding + linear model -> fine-tuned
transformer (DistilBERT/BERT/XLM-R for multilingual incl. Thai: `xlm-roberta-base`,
`airesearch/wangchanberta-base-att-spm-uncased`). LLM zero/few-shot for small labeled data.

## Images, audio, signals
Pretrained CNN/ViT with transfer learning; for vibration/sensor signals compare
hand-crafted features (FFT bands, RMS, kurtosis) + GBM against 1D-CNN. See `knowledge/dl/fields.md`.

## Practical defaults
- Gradient boosting: learning_rate 0.05, num_leaves 31 / max_depth 6, early stopping 100
  rounds on a validation fold, n_estimators up to 5000.
- Random forest: 500 trees, max_features sqrt, min_samples_leaf 1-5.
- Logistic regression: scale features, C via CV, class_weight='balanced' for imbalance.
