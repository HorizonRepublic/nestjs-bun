bun build --compile src/main.ts --outfile cats \
  --external @nestjs/microservices \
  --external @nestjs/websockets \
  --external @nestjs/platform-express \
  --external class-validator \
  --external class-transformer
