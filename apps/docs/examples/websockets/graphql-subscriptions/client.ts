import { createClient } from 'graphql-ws';

const client = createClient({ url: 'ws://localhost:3000/graphql' });

for await (const { data } of client.iterate({
  query: 'subscription { catAdded }',
})) {
  console.log(data);
}
