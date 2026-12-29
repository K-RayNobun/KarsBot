import React, { useState, useEffect, useRef } from 'react';
import { QrCode, Smartphone, RefreshCw, CheckCircle, AlertCircle, Copy, Check } from 'lucide-react';
import './whatsapp-connection.css';

const StatusStep = {
  IDLE: 'idle',
  GENERATING: 'generating', 
  READY: 'ready',
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  FAILED: 'failed',
  PAIRING_CODE: 'pairing_code'
};

const WhatsAppConnection = ({ onConnected, onSkip }) => {
  const [status, setStatus] = useState(StatusStep.IDLE);
  const [qrData, setQrData] = useState(null);
  const [pairingCode, setPairingCode] = useState(null);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const connectedCountRef = useRef(0);
  const intervalRef = useRef(null);

  const maxRetries = 10;

  useEffect(() => {
    initiateConnection();
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, []);

  const initiateConnection = async () => {
    setStatus(StatusStep.GENERATING);
    setError(null);
    setQrData(null);
    setPairingCode(null);
    connectedCountRef.current = 0;

    try {
      await api.post('/sessions/connect', { 
        userJid: localStorage.getItem('userJid') || 'default' 
      });
      startPolling();
    } catch (err) {
      console.error('Connection initiation failed:', err);
      setStatus(StatusStep.FAILED);
      setError('Unable to reach the bot server. Please check your connection.');
    }
  };

  const startPolling = () => {
    if (intervalRef.current) clearInterval(intervalRef.current);
    
    intervalRef.current = setInterval(async () => {
      try {
        const res = await api.get('/qr');
        const data = res.data;
        
        if (data.connected) {
          connectedCountRef.current += 1;
          if (connectedCountRef.current >= 2) {
            setStatus(StatusStep.CONNECTED);
            clearInterval(intervalRef.current);
            setTimeout(() => onConnected && onConnected(), 1500);
          }
        } else {
          connectedCountRef.current = 0;
          
          if (data.qr) {
            setQrData(data.qr);
            setStatus(StatusStep.READY);
          } else if (data.status === 'WAITING_FOR_SCAN') {
            setStatus(StatusStep.READY);
          } else if (data.qr && data.qr.startsWith('PAIRING_CODE:')) {
            setPairingCode(data.qr.replace('PAIRING_CODE:', ''));
            setStatus(StatusStep.PAIRING_CODE);
            clearInterval(intervalRef.current);
          } else {
            setStatus(StatusStep.GENERATING);
          }
        }
      } catch (err) {
        console.error('Polling error:', err);
        if (retryCount < maxRetries) {
          setRetryCount(prev => prev + 1);
        } else {
          setStatus(StatusStep.FAILED);
          setError('Connection timeout. Please try again.');
          clearInterval(intervalRef.current);
        }
      }
    }, 3000);
  };

  const handleRetry = () => {
    setRetryCount(0);
    initiateConnection();
  };

  const copyToClipboard = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Copy failed:', err);
    }
  };

  const renderContent = () => {
    switch (status) {
      case StatusStep.GENERATING:
        return (
          <div className="wa-state">
            <div className="wa-spinner" />
            <h3 className="wa-title">Initializing Connection</h3>
            <p className="wa-subtitle">Preparing your WhatsApp session...</p>
          </div>
        );

      case StatusStep.READY:
        return (
          <div className="wa-state">
            <div className="wa-qr-container">
              {qrData && (
                <img 
                  src={`https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(qrData)}`} 
                  alt="WhatsApp QR Code" 
                  className="wa-qr-image"
                />
              )}
            </div>
            <h3 className="wa-title">Scan to Connect</h3>
            <p className="wa-steps">
              <span className="wa-step">1</span> Open WhatsApp on your phone
              <br />
              <span className="wa-step">2</span> Tap <strong>Menu</strong> → <strong>Linked Devices</strong>
              <br />
              <span className="wa-step">3</span> Tap <strong>Link a Device</strong>
              <br />
              <span className="wa-step">4</span> Scan the code above
            </p>
            <p className="wa-hint">The QR code refreshes automatically</p>
          </div>
        );

      case StatusStep.PAIRING_CODE:
        return (
          <div className="wa-state">
            <div className="wa-pairing-container">
              <div className="wa-pairing-icon">
                <Smartphone size={48} />
              </div>
              <h3 className="wa-title">Enter Pairing Code</h3>
              <p className="wa-subtitle">Use this code on your WhatsApp to link this device</p>
              
              <div className="wa-code-display" onClick={() => copyToClipboard(pairingCode)}>
                <span className="wa-code">{pairingCode}</span>
                <button className="wa-copy-btn" title="Copy code">
                  {copied ? <Check size={18} /> : <Copy size={18} />}
                </button>
              </div>
              
              <p className="wa-steps">
                <span className="wa-step">1</span> Open WhatsApp → Settings → Linked Devices
                <br />
                <span className="wa-step">2</span> Tap "Link a device" → "Link with phone number instead"
                <br />
                <span className="wa-step">3</span> Enter the code: <strong>{pairingCode}</strong>
              </p>
            </div>
          </div>
        );

      case StatusStep.CONNECTING:
        return (
          <div className="wa-state">
            <div className="wa-spinner" />
            <h3 className="wa-title">Establishing Connection</h3>
            <p className="wa-subtitle">Verifying your WhatsApp account...</p>
          </div>
        );

      case StatusStep.CONNECTED:
        return (
          <div className="wa-state">
            <div className="wa-success-icon">
              <CheckCircle size={56} />
            </div>
            <h3 className="wa-title wa-title-success">Successfully Connected</h3>
            <p className="wa-subtitle">Your WhatsApp session is now active</p>
            <div className="wa-spinner" style={{ marginTop: '1rem' }} />
          </div>
        );

      case StatusStep.FAILED:
        return (
          <div className="wa-state">
            <div className="wa-error-icon">
              <AlertCircle size={48} />
            </div>
            <h3 className="wa-title wa-title-error">Connection Failed</h3>
            <p className="wa-error-msg">{error}</p>
            <button className="wa-retry-btn" onClick={handleRetry}>
              <RefreshCw size={16} /> Try Again
            </button>
          </div>
        );

      default:
        return null;
    }
  };

  const isActive = status !== StatusStep.CONNECTED && status !== StatusStep.FAILED;

  return (
    <div className="wa-wrapper">
      <div className="wa-card">
        <div className="wa-header">
          <div className="wa-logo">
            <QrCode size={24} />
          </div>
          <div>
            <h2 className="wa-heading">Connect WhatsApp</h2>
            <p className="wa-tagline">Link your account to start automating</p>
          </div>
        </div>

        <div className={`wa-body ${isActive ? 'wa-body-active' : ''}`}>
          {renderContent()}
        </div>

        <div className="wa-footer">
          <button 
            className="wa-skip-btn" 
            onClick={onSkip}
            disabled={isActive}
          >
            Skip for now
          </button>
        </div>
      </div>
    </div>
  );
};

export default WhatsAppConnection;