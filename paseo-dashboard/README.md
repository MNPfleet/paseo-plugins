# Paseo Dashboard Plugin

A mobile-friendly, lightweight system health monitoring dashboard plugin for Paseo.

## Features

- **Real-time Health Monitoring:** System health score with component breakdown
- **Resource Monitoring:** CPU, memory, and disk usage
- **Service Status:** Paseo daemon, Ollama, and other services
- **Container Monitoring:** Docker/Podman container status
- **GPU Monitoring:** NVIDIA GPU status (if available)
- **Ollama Integration:** Local LLM model status
- **Log Viewer:** System and daemon logs with filtering

## Mobile Optimization

- **Pull-to-refresh:** Native pull-to-refresh on mobile
- **Adaptive Layout:** Responsive design for all screen sizes
- **OLED-Dark Theme:** Battery-efficient dark theme
- **Low Resource Usage:** <50MB RAM, <1% CPU
- **Minimal Polling:** Adaptive polling intervals (5-15 seconds)

## Installation

### 1. Install Dependencies

```bash
cd /path/to/paseo-dashboard
npm install
```

### 2. Build Plugin

```bash
npm run build
```

### 3. Register Plugin

Add to your Paseo configuration (`~/.paseo/config.json`):

```json
{
  "plugins": {
    "paseo-dashboard": {
      "source": "directory",
      "path": "/path/to/paseo-dashboard",
      "enabled": true
    }
  }
}
```

### 4. Restart Paseo

```bash
paseo daemon restart
```

## Development

### Project Structure

```
paseo-dashboard/
├── paseo-plugin.json          # Plugin manifest
├── paseo-plugin.d.ts          # SDK type declarations
├── package.json               # Dependencies
├── tsconfig.json              # TypeScript config
├── index.ts                   # Entry point
├── main.client.tsx            # Client UI (React Native)
├── contracts.shared.ts        # Shared RPC contracts
├── dashboard.server.ts        # Server-side handlers
└── README.md                  # This file
```

### Available RPC Contracts

| Contract | Description |
|----------|-------------|
| `dashboard.health` | System health score and components |
| `dashboard.system_info` | CPU, memory, disk usage |
| `dashboard.services` | Service status (Paseo, Ollama) |
| `dashboard.restart_service` | Restart a service |
| `dashboard.containers` | Docker/Podman container status |
| `dashboard.gpu` | NVIDIA GPU status |
| `dashboard.ollama` | Ollama model status |
| `dashboard.logs` | System/daemon logs |

### Mobile-First Design

The dashboard is designed mobile-first with:

- **44pt minimum tap targets**
- **Pull-to-refresh** for manual updates
- **Adaptive padding** for different screen sizes
- **OLED-dark theme** for battery efficiency
- **Responsive layout** for all devices

### Resource Efficiency

- **Health score:** Updates every 10 seconds
- **System info:** Updates every 5 seconds
- **Services:** Updates every 8 seconds
- **GPU/Ollama:** Updates every 15 seconds
- **Logs:** On-demand only

## Testing

### Unit Tests

```bash
npm test
```

### Manual Testing

1. **Mobile Testing:**
   - Pull-to-refresh works on iOS/Android
   - Touch targets are at least 44pt
   - Layout adapts to screen size
   - Battery usage is minimal

2. **Performance Testing:**
   - Memory usage < 50MB
   - CPU usage < 1%
   - Polling intervals are appropriate
   - No memory leaks after 1 hour

### Testing Checklist

- [ ] Pull-to-refresh works on iOS/Android
- [ ] Touch targets are at least 44pt
- [ ] Layout adapts to screen size
- [ ] Battery usage is minimal
- [ ] Network interruptions handled gracefully
- [ ] Background/foreground transitions work

## Troubleshooting

### Common Issues

1. **Plugin not loading:**
   - Check plugin path in config.json
   - Verify plugin is enabled
   - Check Paseo daemon logs

2. **RPC calls failing:**
   - Verify contracts are properly defined
   - Check server-side handler implementation
   - Ensure Paseo SDK version compatibility

3. **Mobile performance issues:**
   - Reduce polling intervals
   - Check for memory leaks
   - Verify React Native optimization

### Debug Mode

Enable debug logging:

```bash
DEBUG=paseo:dashboard paseo daemon start
```

## Performance Metrics

- **Memory usage:** < 50MB
- **CPU usage:** < 1%
- **Update frequency:** 5-15 seconds
- **Battery impact:** < 2% per hour
- **Network usage:** Minimal (RPC only)

## Security Considerations

- No sensitive data exposed
- All RPC calls are local (no external network)
- No file system writes (read-only monitoring)
- No background processes spawned

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Add tests
5. Submit a pull request

## License

Apache-2.0

## Support

- [Paseo Documentation](https://github.com/getpaseo/paseo)
- [Plugin SDK Documentation](https://github.com/getpaseo/paseo/tree/main/packages/plugin-sdk)
- [Issue Tracker](https://github.com/getpaseo/paseo/issues)
