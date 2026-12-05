import { google } from 'googleapis';
import dotenv from 'dotenv';

dotenv.config();

function requireEnv(name: string): string {
    const value = process.env[name];
    if (!value || value === 'placeholder') {
        throw new Error(`Missing or invalid required environment variable: ${name}`);
    }
    return value;
}

// Helper to get OAuth2 client safely
export const getOAuth2Client = () => {
    const clientId = requireEnv('GOOGLE_CLIENT_ID');
    const clientSecret = requireEnv('GOOGLE_CLIENT_SECRET');
    const redirectUri =
        process.env.NODE_ENV === 'production'
            ? requireEnv('GOOGLE_REDIRECT_URI')
            : process.env['GOOGLE_REDIRECT_URI'] || 'http://localhost:3000/api/auth/google/callback';

    return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
};

// For backward compatibility but using the helper
// const oauth2Client = getOAuth2Client(); // Removed global instance to avoid build-time placeholder issues

export const getAuthUrl = () => {
    const client = getOAuth2Client();
    const scopes = [
        'https://www.googleapis.com/auth/userinfo.profile',
        'https://www.googleapis.com/auth/userinfo.email',
        'https://www.googleapis.com/auth/gmail.readonly',
    ];

    return client.generateAuthUrl({
        access_type: 'offline',
        scope: scopes,
        prompt: 'consent'
    });
};

export const getTokens = async (code: string) => {
    const client = getOAuth2Client();
    const { tokens } = await client.getToken(code);
    return tokens;
};

export const getUserInfo = async (accessToken: string) => {
    const client = getOAuth2Client();
    const oauth2 = google.oauth2({
        auth: client,
        version: 'v2'
    });

    client.setCredentials({ access_token: accessToken });

    const userInfo = await oauth2.userinfo.get();
    return userInfo.data;
};

export const getGmailClient = (accessToken: string, refreshToken?: string) => {
    const client = getOAuth2Client();

    client.setCredentials({
        access_token: accessToken,
        refresh_token: refreshToken
    });

    return google.gmail({ version: 'v1', auth: client });
}

export const setupGmailWatch = async (accessToken: string, refreshToken?: string) => {
    const gmail = getGmailClient(accessToken, refreshToken);

    const projectId = requireEnv('GOOGLE_PROJECT_ID');
    const topic = requireEnv('PUBSUB_TOPIC_NAME');
    const topicName = `projects/${projectId}/topics/${topic}`;

    const response = await gmail.users.watch({
        userId: 'me',
        requestBody: {
            topicName: topicName,
            labelIds: ['INBOX']
        }
    });

    return response.data;
}
