// 켠 서버의 안쪽을 묻는 대로 알려 준다 (google.test.ts). 서버의 코드는 그대로이고, 시험이 --import로 함께 읽힌다
process.on('message', async ({sealed, account, name}) => {
  const {unseal} = await import('../src/server/vault.ts');
  process.send({env: {...process.env}, opened: unseal(account, name, sealed)});
});
