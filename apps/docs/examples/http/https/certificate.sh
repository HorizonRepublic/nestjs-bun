mkdir -p secrets
openssl req -x509 -newkey ec -nodes -days 30 \
  -pkeyopt ec_paramgen_curve:prime256v1 -pkeyopt ec_param_enc:named_curve \
  -subj /CN=localhost -addext subjectAltName=DNS:localhost \
  -keyout secrets/key.pem -out secrets/cert.pem
