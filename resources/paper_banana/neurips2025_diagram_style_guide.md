# NeurIPS / CVPR Architecture & Pipeline Diagram Style Guide (PaperBanana)

1. **Hierarchical Spatial Composition**: Organize compute flows along a crisp left-to-right or top-to-bottom axis divided into 2–4 semantic zones (Input/Tokenizer, Core Architecture/Blocks, Loss/Training Supervision, Inference/Routing Output).
2. **Color Discipline & Semantic Contrast**: Use soft pastel fills (`#EDF4FF`, `#F0FAF4`, `#FFF6EC`, `#F8F0FC`) paired with refined 1.5px borders (`#2B5C8F`, `#2E7D52`, `#C05621`, `#6B46C1`). Keep background pure `#FFFFFF`.
3. **Standard Technical Iconography**:
   - **Snowflake icon**: Frozen pretrained backbone / detached parameters (`stop-gradient`).
   - **Flame icon**: Trainable weights / gradient-updated adapters.
   - **Plus in circle / Circle multiply**: Element-wise residual sum vs gating modulation.
4. **Zero Redundant Banners**: Do NOT render title banners or `"Figure X:"` strings inside the generated image canvas—LaTeX handles figure numbering and captions cleanly.
5. **Clean Connector Arrows**: Route orthogonal or gently curved vector-like arrows with explicit tensor dimension or routing annotations without crossing box interiors.
