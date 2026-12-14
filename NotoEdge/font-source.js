globalThis.notoSource = (name) => {
  const names = new Set([name, name + ' Regular', name.replace(/\s/g, '') + '-Regular']);
  if (/^Noto Sans SC( Regular)?$/i.test(name)) {
    return 'local("Noto Sans SC Regular"), local("NotoSansSCRegular"), local("NotoSansSC-Regular"), local("Noto Sans SC")';
  }
  return [...names].map((n) => 'local(' + JSON.stringify(n) + ')').join(', ');
};
