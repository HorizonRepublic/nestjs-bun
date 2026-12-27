HEALTHCHECK --start-period=30s --start-interval=1s CMD ["bun", "-e", \
  "process.exit((await fetch('http://127.0.0.1:3000/health')).ok ? 0 : 1)"]
