// LiveNote only uses the speech engine, which never reads images.
module.exports = function sharp() {
  throw new Error('Reading images isn’t included in LiveNote.')
}
