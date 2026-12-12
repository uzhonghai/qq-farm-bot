export {};

const { sendMsgAsync } = require('../../utils/network');

const SERVICE = 'gamepb.closefriendpb.CloseFriendService';
const EMPTY_REQUEST = Buffer.alloc(0);
const READS = [
    { key: 'relations', method: 'GetCloseFriends', request: EMPTY_REQUEST, emptyReply: Buffer.from([0x18, 0x01]) },
    { key: 'candidates', method: 'GetCloseFriendCandidates', request: EMPTY_REQUEST },
    { key: 'applications', method: 'GetCloseFriendApplications', request: EMPTY_REQUEST },
    { key: 'interactions', method: 'GetCloseFriendInteractions', request: Buffer.from([0x08, 0x01]) },
] as const;

type CloseFriendReadState = 'empty' | 'unverified' | 'unavailable';
type CloseFriendStatus = Record<typeof READS[number]['key'], CloseFriendReadState>;

async function getCloseFriendStatus(): Promise<CloseFriendStatus> {
    const states = await Promise.all(READS.map(async (read) => {
        try {
            const { body } = await sendMsgAsync(SERVICE, read.method, read.request);
            // QQ 1.18.0.7 的零密友回包含一个标志。其余未验证结构不能当作空列表。
            const empty = body.length === 0 || ('emptyReply' in read && Buffer.from(body).equals(read.emptyReply));
            return [read.key, empty ? 'empty' : 'unverified'] as const;
        } catch {
            return [read.key, 'unavailable'] as const;
        }
    }));
    return Object.fromEntries(states) as CloseFriendStatus;
}

module.exports = { getCloseFriendStatus };
