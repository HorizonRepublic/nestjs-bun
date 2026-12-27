import { io } from 'socket.io-client';

const socket = io('http://localhost:3000');

console.log(await socket.emitWithAck('find', 'Mia'));
socket.disconnect();
