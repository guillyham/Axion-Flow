# Text-only image adapter

MIT, original Axion Flow code. Scoped to `@huggingface/transformers>sharp` only.
The upstream module imports Sharp at startup even for text embeddings. We use no image pipelines;
this fail-closed adapter prevents the unused native libvips/LGPL distribution entering the new
dependency chain. Calling an image pipeline throws explicitly. It does not replace any application
image handling. The real-model regression test verifies text extraction through this adapter.
