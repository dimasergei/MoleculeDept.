'use strict';
const pinned=/^[a-z0-9][a-z0-9_.\/-]{0,190}@sha256:[0-9a-f]{64}$/;
// Private offline builds have an immutable config digest before they have a registry digest.
const localImage=value=>typeof value==='string'&&(pinned.test(value)||/^sha256:[a-f0-9]{64}$/.test(value));
module.exports={pinned,localImage};
