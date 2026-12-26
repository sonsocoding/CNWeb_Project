import { GoogleGenAI } from '@google/genai';
import { prisma } from '../../db';

const VECTOR_SIZE = 768; // phải khớp vector(768) trong schema.prisma
const SCORE_THRESHOLD = 0.62; // cosine similarity; câu tiếng Việt đúng đạt 0.62–0.69, câu lạc đề dưới 0.60
const EMBEDDING_MODEL = 'gemini-embedding-001';

function l2Normalize(values: number[]): number[] {
  let sumSq = 0;
  for (const v of values) sumSq += v * v;
  const norm = Math.sqrt(sumSq);
  if (!norm) return values;
  return values.map((v) => v / norm);
}

async function generateEmbedding(text: string, taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY'): Promise<number[]> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return [];

  const ai = new GoogleGenAI({ apiKey });
  const result = await ai.models.embedContent({
    model: EMBEDDING_MODEL,
    contents: text,
    config: { taskType, outputDimensionality: VECTOR_SIZE },
  });

  const raw = (result.embeddings?.[0]?.values as number[] | undefined) ?? [];
  return raw.length ? l2Normalize(raw) : [];
}

/**
 * Generate embedding and store it on the product row.
 * Throw error if Gemini doesn't return vector (to let sync script count errors).
 */
export async function upsertProductVector(product: {
  id: number;
  name: string;
  description: string | null;
  price?: number;
  categoryName?: string | null;
}): Promise<void> {
  const text = [
    product.name,
    product.categoryName ? `Category: ${product.categoryName}` : null,
    product.price !== undefined ? `Price: $${product.price}` : null,
    product.description,
  ]
    .filter(Boolean)
    .join(' — ');
  const vector = await generateEmbedding(text, 'RETRIEVAL_DOCUMENT');

  if (!vector.length) {
    throw new Error(`Cannot generate embedding for product ID ${product.id}`);
  }

  await prisma.$executeRaw`
    UPDATE "Product" SET embedding = ${JSON.stringify(vector)}::vector WHERE id = ${product.id}
  `;
}

export async function deleteProductVector(productId: number): Promise<void> {
  await prisma.$executeRaw`UPDATE "Product" SET embedding = NULL WHERE id = ${productId}`;
}

/**
 * Semantic search over product embeddings (pgvector cosine distance).
 * Return [] if Gemini is not configured or the query fails.
 */
export async function searchVectors(keyword: string, limit: number): Promise<{ id: number; score: number }[]> {
  try {
    const vector = await generateEmbedding(keyword, 'RETRIEVAL_QUERY');
    if (!vector.length) return [];

    const query = JSON.stringify(vector);
    // shortcut: exact scan without an ANN index, add an HNSW index when products reach tens of thousands.
    return await prisma.$queryRaw<{ id: number; score: number }[]>`
      SELECT id, 1 - (embedding <=> ${query}::vector) AS score
      FROM "Product"
      WHERE embedding IS NOT NULL AND 1 - (embedding <=> ${query}::vector) >= ${SCORE_THRESHOLD}
      ORDER BY embedding <=> ${query}::vector
      LIMIT ${limit}
    `;
  } catch (err) {
    console.warn('[AI] Vector search failed:', err);
    return [];
  }
}
