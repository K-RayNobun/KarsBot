const { Worker } = require('bullmq');
const { getSocket } = require('./sessionRegistry');

require('dotenv').config();

const redisHost = process.env.REDIS_HOST || 'localhost';
const redisPort = parseInt(process.env.REDIS_PORT) || 6379;

/**
 * Worker queue execution process.
 * Receives broadcast jobs and deploys listings sequentially to target groups.
 */
function initWorker() {
    console.log('👷 BullMQ Broadcast Worker Initialized. Listening to broadcastQueue...');

    const worker = new Worker('broadcastQueue', async (job) => {
        const { source_session_jid, routing_targets, payload_content } = job.data;
        
        console.log(`🤖 [Worker] Processing job ${job.id} for user session ${source_session_jid}`);
        
        const userJid = source_session_jid;
        const clientSocket = getSocket(userJid) || getActiveSocket();
        if (!clientSocket) {
            throw new Error(`Execution halted: Connection session for ${userJid || 'default'} is offline.`);
        }

        for (let i = 0; i < routing_targets.length; i++) {
            const targetJid = routing_targets[i];
            
            try {
                console.log(`📤 [Worker] Target ${i + 1}/${routing_targets.length} -> Sending to group JID: ${targetJid}`);
                
                // Step 1: Simulate active presence updates to look like a human client
                await clientSocket.sendPresenceUpdate('composing', targetJid);
                
                // Artificial delay: simulate reading/typing duration (3 to 7 seconds)
                const typingSimulationMs = Math.floor(Math.random() * 4000) + 3000;
                await new Promise(resolve => setTimeout(resolve, typingSimulationMs));
                
                await clientSocket.sendPresenceUpdate('paused', targetJid);

                // Step 2: Transmit raw text package to target group
                await clientSocket.sendMessage(targetJid, { text: payload_content.text_body });
                console.log(`✅ [Worker] Sent message to group JID: ${targetJid}`);

                // Step 3: Enforce strict anti-ban entropy spacing before processing next group target (if any remains)
                if (i < routing_targets.length - 1) {
                    const baseDelayMs = 60000; // 60 seconds core window
                    const varianceDelayMs = Math.floor(Math.random() * 45000); // 0-45 seconds drift
                    const totalInterval = baseDelayMs + varianceDelayMs;
                    
                    console.log(`⏳ [Worker] Spacing delay: Waiting ${(totalInterval / 1000).toFixed(1)}s before next broadcast...`);
                    await new Promise(resolve => setTimeout(resolve, totalInterval));
                }

            } catch (error) {
                const statusCode = error?.output?.statusCode || error?.statusCode;
                if (statusCode === 401 || statusCode === 403) {
                    console.error(`❌ Fatal: Session explicitly invalidated by WhatsApp network layer during job execution.`);
                    // Stop processing job if credentials are explicitly rejected by WhatsApp
                    throw new Error(`Fatal session corruption: WhatsApp rejected connection with status ${statusCode}`);
                }
                
                // Log single target failure, allow worker to attempt sending to remaining targets
                console.error(`❌ Target delivery mismatch on container JID: ${targetJid}`, error.message);
            }
        }
    }, { 
        connection: { host: redisHost, port: redisPort },
        concurrency: 1 // Single thread sequential execution to preserve anti-ban heuristics
    });

    worker.on('failed', (job, err) => {
        console.error(`❌ [Worker] Job ${job?.id} failed with error:`, err.message);
    });

    worker.on('completed', (job) => {
        console.log(`✅ [Worker] Job ${job.id} completed successfully.`);
    });
}

module.exports = {
    initWorker
};
