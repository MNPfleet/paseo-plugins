#!/usr/bin/env python3
import re

path = '/home/x/paseo-opencode-rate-limit/index.server.ts'
with open(path, 'r') as f:
    content = f.read()

# Fix imports
old_imports = '''import {
  listProjectsRpc,
  assignProjectRpc,
  startProxyRpc,
  stopProxyRpc,
  getProxyUrlRpc,
  testModelRpc,
  storeApiKeyRpc,
  getApiKeyStatusRpc,
  removeApiKeyRpc,
} from "./shared/rpc.ts";'''

new_imports = '''import {
  listProjectsRpc,
  assignProjectRpc,
  startProxyRpc,
  stopProxyRpc,
  getProxyUrlRpc,
  testModelRpc,
  secretsListRpc,
  secretsUseRpc,
  secretsRevokeRpc,
} from "./shared/rpc.ts";'''

content = content.replace(old_imports, new_imports)

# Fix handler registrations
old_handlers = '''  server.handle(storeApiKeyRpc, createStoreApiKey);
  server.handle(getApiKeyStatusRpc, createGetApiKeyStatus);
  server.handle(removeApiKeyRpc, createRemoveApiKey);'''

new_handlers = '''  server.handle(secretsListRpc, createSecretsList);
  server.handle(secretsUseRpc, createSecretsUse);
  server.handle(secretsRevokeRpc, createSecretsRevoke);'''

content = content.replace(old_handlers, new_handlers)

with open(path, 'w') as f:
    f.write(content)

print('index.server.ts imports and handlers fixed')
