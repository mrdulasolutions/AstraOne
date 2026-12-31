'use strict';
const { run } = require('../src/main/commandsTrials');
if (require.main === module) console.log(JSON.stringify(run()));
module.exports = { run };
