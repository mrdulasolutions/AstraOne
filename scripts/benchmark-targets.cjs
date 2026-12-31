'use strict';
const { run } = require('../src/main/targetsTrials');
if (require.main === module) console.log(JSON.stringify(run()));
module.exports = { run };
