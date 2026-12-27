import type { APIRoute } from 'astro';

import { Benchmark } from '../site/benchmark.ts';

/** The numbers behind the charts, for everybody who wants to compute with them. */
export const GET: APIRoute = () => Response.json(Benchmark.data);
