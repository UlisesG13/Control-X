'use strict';

// Entrada del puente: arranca el servidor del panel y la API.
require('./src/http/server').main().catch(e => {
  console.error('ERROR: ' + e.message);
  process.exit(1);
});
